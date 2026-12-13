"""Station write actions (create/update/delete/property/rating).

Same service layer as auth_account.py: flat functions, `db` first then keyword-only args,
each owns its own authz (require_scope) + validation + persistence so resolvers stay thin
(ADR-014). Repos are pure CRUD (ADR-015); multi-table orchestration (station +
secondary_location) lives here.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from types import SimpleNamespace

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import Perm
from app.core.rbac_scopes import active_team
from app.graphql.scalars import geojson_to_geom, geom_to_geojson
from app.models.auth import User
from app.models.geo import Station, touch
from app.models.station_property import CrowdSourcing, StationProperty
from app.models.team import Team
from app.repositories.geo_repository import (
    crowd_sourcing_repository,
    secondary_location_repository,
    station_property_repository,
    station_repository,
)
from app.repositories.team_repository import team_repository
from app.services.address import apply_address, point_of, unverify_if_moved
from app.services.authz import require_gov_team, require_scope
from app.services.geo_validation import (
    normalize_contact_fields,
    normalize_supply_status,
    validate_point,
)
from app.services.notification_resolver import NotificationRecipientResolver
from app.services.notification_service import NotificationService
from app.services.source import source_for

# `station_properties.property_name` values whose changes are operational status updates
# worth notifying Gov/NGO about (PRD §3 `resource_station_updated`).
#
# These are EAV rows, NOT columns on `stations` — a station's live status is stored in
# `station_properties` (Backend/Spec/Docs/mapping-stations.csv). The previous whitelist
# lived in update_station() and tested keys of the station mutation's `changes` dict, so
# it could never match; it also listed `status` / `power_available` / `capacity_status`,
# none of which exist anywhere in the schema. Every name below is a real row in
# station_property_config (alembic a2a8e4d8c51d).
#
# Deliberately narrow: fast-changing situational-awareness values only. Static descriptors
# (capacity_total, pet_friendly, fuel_types, price, ...) stay silent so the Gov inbox is not
# flooded. Widening this list is a product decision — see PRD Q11.
#
# Which write path reaches which name: a property's value lives in `quantity` (Integer
# properties) or in `comment` (Boolean/Enum properties — see scripts/seed_mock_scenarios.sql).
# UpdateStationPropertyInput exposes only quantity/status/weightings, so the four
# comment-backed names below change exclusively through the suggestion workflow
# (SUGGESTABLE_FIELDS in app/graphql/suggestions/fields.py). Both paths notify.
OPERATIONAL_PROPERTY_NAMES = {
    "beds_available",  # shelter — 剩餘床位 (Integer → quantity)
    "capacity_available",  # medical — 可收治量 (Integer → quantity)
    "water_level",  # water — 供水充足程度 (Enum → comment)
    "is_open",  # gas_station — 是否營業 (Boolean → comment)
    "supply_rationed",  # supply — 是否限量 (Boolean → comment)
    "power_stable",  # power — 供電是否穩定 (Boolean → comment)
}


async def notify_operational_status_change(
    db: AsyncSession, *, station_uuid: str, property_name: str, actor_uuid: str | None
) -> None:
    """Tell Gov staff and the station's team admins that a station's live status changed.

    Shared by direct property edits and suggestion merges and revokes. Callers commit their
    own write first and pass plain values, because dispatch() commits and expires ORM objects.
    """
    station = await station_repository.get_by_uuid_active(db, station_uuid)
    params = {
        "station_name": station.name if station else None,
        "station_type": station.type if station else None,
        "change": "status",
        "property_name": property_name,
        "station_uuid": station_uuid,
    }
    station_name = params["station_name"] or "物資站"
    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, station_uuid)
    await NotificationService.dispatch(
        db,
        event_type="resource_station_updated",
        title=f"🏢 資源物資站狀態更新：{station_name}",
        body=f"物資站「{station_name}」的「{property_name}」已更新，請留意最新營運狀況。",
        params=params,
        priority="medium",
        actor_uuid=actor_uuid,
        ref_type="station",
        ref_uuid=station_uuid,
        explicit_recipients=recipients,
    )


@dataclass(frozen=True)
class StationFields:
    """A station that passed authz and validation but is not written yet."""

    point: dict
    values: dict
    secondary_location: dict | None


async def validate_station(
    db: AsyncSession,
    *,
    actor: User,
    geometry: dict,
    type: str | None,
    name: str | None,
    description: str | None,
    op_hour: str | None,
    level: int,
    comment: str | None,
    visibility: str,
    contact_name: str | None = None,
    contact_email: str | None = None,
    contact_phone: str | None = None,
    operational_status: str = "active",
    supply_status: str | None = None,
    secondary_location: dict | None = None,
) -> StationFields:
    """Checkpoint 1 plus every input check `create_station` makes, without writing anything.

    `source` is not an argument: the identity making the station decides it.
    """
    await require_scope(actor, Perm.STATION_ADD, db)
    validate_point(geometry)
    contacts = normalize_contact_fields(
        {
            "contact_name": contact_name,
            "contact_email": contact_email,
            "contact_phone": contact_phone,
        }
    )
    secondary_location = apply_address(secondary_location, point=point_of(geometry))
    return StationFields(
        point=geometry,
        values={
            "type": type,
            "name": name,
            "description": description,
            "op_hour": op_hour,
            "level": level,
            "comment": comment,
            "source": source_for(actor),
            "visibility": visibility,
            # Spread the normalized values, never the raw arguments: the length check ran
            # against the stripped strings, so storing the originals is what round 3 of the
            # PR #40 review found leaking the INSERT.
            **contacts,
            "operational_status": operational_status,
            "supply_status": normalize_supply_status(supply_status),
        },
        secondary_location=secondary_location,
    )


async def insert_station(db: AsyncSession, *, actor: User, fields: StationFields) -> Station:
    """Write a validated station and its address, and flush. The caller owns the commit."""
    station = await station_repository.add(
        db,
        obj_in={
            "geometry": geojson_to_geom(fields.point),
            "created_by": str(actor.uuid),
            # Created as a team → that team runs it; as a platform identity (incl. citizens) →
            # unassigned until gov assigns it (ADR-285). Bulk import creates through here too.
            "team_uuid": active_team(actor),
            **fields.values,
            # Stamped on every operational_status assignment, including creation, so
            # analytics' freshness-trend query never has to special-case a null here.
            "status_changed_at": datetime.now(UTC),
            # Unlike the status, a supply status starts out unset; its stamp says how old the
            # line is, so there is nothing to date until there is a line (ADR-333).
            "supply_status_updated_at": (
                datetime.now(UTC) if fields.values.get("supply_status") is not None else None
            ),
        },
    )
    if fields.secondary_location:
        await secondary_location_repository.add(
            db, obj_in={"geometry_uuid": str(station.uuid), **fields.secondary_location}
        )
    return station


async def announce_station_created(db: AsyncSession, *, station: Station, actor_uuid: str) -> None:
    """Send the resource_station_updated notice for a committed new station.

    Every path that creates a station calls this after its commit, so the GraphQL two-phase
    create notifies exactly like batch import does.
    """
    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, str(station.uuid))
    await NotificationService.dispatch(
        db,
        event_type="resource_station_updated",
        title=f"🏢 新建物資資源站：{station.name or '物資站'}",
        body=f"新建物資資源站「{station.name or station.uuid}」，請留意物資與避難整備狀況。",
        params={
            "station_name": station.name,
            "station_type": station.type,
            "change": "created",
            "property_name": None,
            "station_uuid": str(station.uuid),
        },
        priority="medium",
        actor_uuid=actor_uuid,
        ref_type="station",
        ref_uuid=station.uuid,
        explicit_recipients=recipients,
    )
    await db.refresh(station)


async def create_station(
    db: AsyncSession,
    *,
    actor: User,
    geometry: dict,
    type: str | None,
    name: str | None,
    description: str | None,
    op_hour: str | None,
    level: int,
    comment: str | None,
    visibility: str,
    contact_name: str | None = None,
    contact_email: str | None = None,
    contact_phone: str | None = None,
    operational_status: str = "active",
    supply_status: str | None = None,
    secondary_location: dict | None = None,
) -> Station:
    """Create a station (checkpoint 1 only — a new station has no prior owner to scope-check).

    Validate, insert, one commit that makes the station + address pair atomic, then notify.
    No duplicate check, and nothing in `app/` calls it any more: the GraphQL path goes through
    `dedup_submission.submit_new_station`, and batch import through `bulk_import._create_station`
    (ADR-398), both of which run the same two steps around one.
    """
    actor_uid = actor.uuid
    fields = await validate_station(
        db,
        actor=actor,
        geometry=geometry,
        type=type,
        name=name,
        description=description,
        op_hour=op_hour,
        level=level,
        comment=comment,
        visibility=visibility,
        contact_name=contact_name,
        contact_email=contact_email,
        contact_phone=contact_phone,
        operational_status=operational_status,
        supply_status=supply_status,
        secondary_location=secondary_location,
    )
    station = await insert_station(db, actor=actor, fields=fields)
    await db.commit()
    await db.refresh(station)
    await announce_station_created(db, station=station, actor_uuid=actor_uid)
    return station


async def update_station(
    db: AsyncSession, *, actor: User, uuid: str, geometry: dict | None = None, changes: dict
) -> Station:
    """Update a station (checkpoint 1 station.edit, then checkpoint 2 against the loaded station).

    `changes` is the already-diffed non-geometry field dict (UNSET handling stays in the
    resolver); `geometry` is the raw GeoJSON dict, kept separate as it needs validating.
    """
    station = await station_repository.get_by_uuid_active(db, uuid)
    if not station:
        raise ValueError("Station not found")
    await require_scope(actor, Perm.STATION_EDIT, db, resource=station)

    obj_in = normalize_contact_fields(changes)
    if geometry is not None:
        validate_point(geometry)
        await unverify_if_moved(db, str(station.uuid), station.geometry, geometry)
        # A re-sent point is not a move, and assigning it anyway would count as a change.
        if point_of(geom_to_geojson(station.geometry)) != point_of(geometry):
            obj_in["geometry"] = geojson_to_geom(geometry)
    # Only re-stamp on an actual transition. Testing for the key's presence instead
    # meant a client that PUTs the whole form back bumped status_changed_at on every
    # save, and station_freshness_trend reads exactly that column — so an unchanged
    # station kept re-entering the "closed" series.
    if obj_in.get("operational_status") not in (None, station.operational_status):
        obj_in["status_changed_at"] = datetime.now(UTC)
    # Same rule for the supply status (ADR-333), except that clearing it is a change too.
    if "supply_status" in obj_in:
        obj_in["supply_status"] = normalize_supply_status(obj_in["supply_status"])
        if obj_in["supply_status"] != station.supply_status:
            obj_in["supply_status_updated_at"] = datetime.now(UTC)
    updated = await station_repository.update(db, db_obj=station, obj_in=obj_in)

    # 觸發通知
    #
    # No operational-status branch here on purpose: the per-resource live status
    # (beds_available, water_level, is_open, ...) is not a column on `stations`, so those
    # names can never appear in `changes`. `resource_station_updated` for status changes
    # fires from update_station_property() instead. Reviewers hear about suspected duplicates
    # when a pair card is written (services/dedup_review.notify_new_cards, ADR-345), not here.

    await db.refresh(updated)
    return updated


async def delete_station(db: AsyncSession, *, actor: User, uuid: str) -> None:
    """Soft-delete a station (checkpoint 1 station.delete, then checkpoint 2 against it)."""
    station = await station_repository.get_by_uuid_active(db, uuid)
    if not station:
        raise ValueError("Station not found")
    await require_scope(actor, Perm.STATION_DELETE, db, resource=station)
    await station_repository.soft_delete(db, db_obj=station)


async def _require_station_assigner(db: AsyncSession, actor: User) -> None:
    """The gate on handing out stations: station.assign, from a gov team or a platform identity.

    Checked as a capability alone, like work_zone.assign: assigning is a gov-wide action, and
    checked against the station a `team` grant would 404 on exactly the unassigned stations
    gov is there to hand out.
    """
    await require_scope(actor, Perm.STATION_ASSIGN, db)
    await require_gov_team(db, actor, detail="Only gov teams may assign stations.")


async def list_assignable_teams(db: AsyncSession, *, actor: User) -> list[Team]:
    """Every team a station can be handed to — the active ones, whoever's they are (ADR-285).

    Behind the same gate as assign_station, so the picker is offered exactly where the
    assignment would succeed. It is not team.view: a gov member hands stations to teams it
    cannot otherwise browse, and sees only what `AssignedTeamType` shows of them.
    """
    await _require_station_assigner(db, actor)
    return await team_repository.list_active(db, extra_filters=(Team.status == "active",))


async def assign_station(
    db: AsyncSession, *, actor: User, station_uuid: str, team_uuid: str | None
) -> Station:
    """Hand a station to the one team that runs it, or unassign it with `team_uuid=None` (ADR-285).

    Idempotent like assign_zone_to_team: assigning the team it already has changes nothing and
    tells nobody. Otherwise the whole new team hears it got the station and the whole old team
    that it lost it (every member, not only admins).

    The station row stays locked FOR UPDATE until the write commits, so a second assignment
    racing this one reads the team this one left it with. Without the lock both would read
    the same old team: it would hear "unassigned" twice, and the team in between would never
    hear it lost the station. Authorization runs first, so a caller who is refused never
    takes the lock.
    """
    await _require_station_assigner(db, actor)
    station = await db.scalar(
        select(Station).where(Station.uuid == station_uuid, Station.delete_at.is_(None)).with_for_update()
    )
    if not station:
        raise ValueError("Station not found")
    team = None
    if team_uuid is not None:
        # Same create-time check as assign_zone_to_team: a team that goes inactive later keeps
        # its stations until gov moves them.
        team = await db.scalar(select(Team).where(Team.uuid == team_uuid, Team.delete_at.is_(None)))
        if team is None:
            raise ValueError("Team not found")
        if team.status != "active":
            raise ValueError("Team is not active")

    old_team = str(station.team_uuid) if station.team_uuid else None
    new_team = str(team_uuid) if team_uuid else None
    if old_team == new_team:
        return station

    # Plain values before the write: update() and dispatch() both commit, and the test suite
    # runs with expire_on_commit=True (see update_station_property).
    station_name = station.name or "物資站"
    params = {"station_name": station.name, "station_type": station.type}
    new_team_name = team.name if team else None
    old_team_name = await db.scalar(select(Team.name).where(Team.uuid == old_team)) if old_team else None
    actor_uid = actor.uuid
    updated = await station_repository.update(db, db_obj=station, obj_in={"team_uuid": team_uuid})
    # 收件人＝那一隊全體在籍成員 (ADR-465 決定一)：看得到資源站點管理這個處理頁的人，不再只有 admin。
    # params 帶 team/station uuid 供深層連結。
    team_members = NotificationRecipientResolver.resolve_team
    if new_team:
        await NotificationService.dispatch(
            db,
            event_type="station_assigned",
            title=f"新指派物資站：{station_name}",
            body=f"您的團隊已獲指派負責物資站「{station_name}」。",
            params={
                **params,
                "team_name": new_team_name,
                "team_uuid": new_team,
                "station_uuid": station_uuid,
            },
            priority="high",
            actor_uuid=actor_uid,
            ref_type="station",
            ref_uuid=station_uuid,
            explicit_recipients=await team_members(db, team_uuid=new_team),
        )
    if old_team:
        await NotificationService.dispatch(
            db,
            event_type="station_unassigned",
            title=f"物資站指派已解除：{station_name}",
            body=f"您的團隊對物資站「{station_name}」的指派已解除。",
            params={
                **params,
                "team_name": old_team_name,
                "team_uuid": old_team,
                "station_uuid": station_uuid,
            },
            priority="medium",
            actor_uuid=actor_uid,
            ref_type="station",
            ref_uuid=station_uuid,
            explicit_recipients=await team_members(db, team_uuid=old_team),
        )
    await db.refresh(updated)
    return updated


async def create_station_property(
    db: AsyncSession,
    *,
    actor: User,
    station_uuid: str,
    property_type: str,
    property_name: str,
    quantity: int | None,
    weightings: float,
) -> StationProperty:
    """Add a property to a station — open crowd-sourcing (station.contribute, PR #24 review [5]).

    Capability-only (checkpoint 1): anyone holding station.contribute may attach a property to
    any station; there is deliberately no ownership/zone check (crowd-sourced facility data).
    """
    await require_scope(actor, Perm.STATION_CONTRIBUTE, db)
    station = await station_repository.get_by_uuid_active(db, station_uuid)
    if not station:
        raise ValueError("Station not found")
    touch(station)
    return await station_property_repository.create(
        db,
        obj_in={
            "station_uuid": station_uuid,
            "property_type": property_type,
            "property_name": property_name,
            "quantity": quantity,
            "weightings": weightings,
            "status": "pending",
            "created_by": str(actor.uuid),
        },
    )


async def _property_scope_target(db: AsyncSession, prop: StationProperty) -> SimpleNamespace:
    """Scope target for a station property (ADR-052, direction B).

    A StationProperty has no team or geometry of its own, so it borrows its parent station's:
    the team for `team` scope (ADR-285), so a team's station.edit reaches properties on the
    stations assigned to it, and the location for `zone` scope. `own` still means the
    property's own creator.
    """
    station = await station_repository.get_by_uuid_active(db, prop.station_uuid)
    return SimpleNamespace(
        created_by=prop.created_by,
        team_uuid=station.team_uuid if station else None,
        geometry=station.geometry if station else None,
    )


async def update_station_property(
    db: AsyncSession, *, actor: User, uuid: str, changes: dict
) -> StationProperty:
    """Update a station property (checkpoint 1 station.edit, then checkpoint 2 against it).

    The property has no team or geometry, so checkpoint 2 borrows the parent station's
    (ADR-052, ADR-285); `own` resolves against the property's creator. Without this a team
    role (`station.edit=team`) could never edit any property, even on its own stations.

    Changing an operational value (OPERATIONAL_PROPERTY_NAMES) also fires
    `resource_station_updated` to all Gov staff plus the admins of the station's team
    (ADR-285) — those values are EAV rows here, not columns on `stations`. This mutation
    only reaches the Integer ones (it writes `quantity`); the Boolean/Enum ones live in
    `comment` and are changed through the suggestion workflow, which notifies too.
    """
    prop = await station_property_repository.get_by_uuid_active(db, uuid)
    if not prop:
        raise ValueError("Station property not found")
    await require_scope(actor, Perm.STATION_EDIT, db, resource=await _property_scope_target(db, prop))

    # Hoist everything the notification needs before the write. Production sessions use
    # expire_on_commit=False (app/db/session.py), but the test suite deliberately runs with
    # SQLAlchemy's default True (tests/conftest.py) so this class of bug cannot hide; under
    # that setting repository.update() and dispatch() both expire every loaded object.
    property_name = prop.property_name
    station_uuid = str(prop.station_uuid)
    actor_uid = actor.uuid
    old_value = (prop.quantity, prop.comment)

    # A verdict on the property (pending/verified/rejected) says it was checked, not that it changed.
    if any(getattr(prop, field) != value for field, value in changes.items() if field != "status") and (
        station := await station_repository.get_by_uuid_active(db, station_uuid)
    ):
        touch(station)
    updated = await station_property_repository.update(db, db_obj=prop, obj_in=changes)

    # `comment` cannot change here — UpdateStationPropertyInput has no such field — but it is
    # part of the comparison so this stays correct if the input ever gains one.
    if (
        property_name in OPERATIONAL_PROPERTY_NAMES
        and updated.status != "rejected"
        and (updated.quantity, updated.comment) != old_value
    ):
        await notify_operational_status_change(
            db, station_uuid=station_uuid, property_name=property_name, actor_uuid=actor_uid
        )
        await db.refresh(updated)

    return updated


async def rate_station_property(
    db: AsyncSession,
    *,
    actor: User,
    station_uuid: str,
    item_uuid: str | None,
    rating: str,
    distance_from_geometry: float | None,
) -> CrowdSourcing:
    """Submit or update a crowd-sourced rating for a station property — open (station.contribute).

    Ratings are inherently submitted by non-owners, so this is capability-only (checkpoint 1);
    there is deliberately no ownership check.
    """
    await require_scope(actor, Perm.STATION_CONTRIBUTE, db)

    result = await db.execute(
        select(StationProperty).where(
            StationProperty.uuid == item_uuid,
            StationProperty.station_uuid == station_uuid,
        )
    )
    if not result.scalar_one_or_none():
        raise ValueError("Item not found for this station")

    return await crowd_sourcing_repository.upsert(
        db,
        station_uuid=station_uuid,
        item_uuid=item_uuid,
        user_uuid=str(actor.uuid),
        credibility_score=actor.credibility_score,
        rating=rating,
        distance=distance_from_geometry,
    )
