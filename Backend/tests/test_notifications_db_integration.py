"""Database-backed integration tests for notification resolver and persistence.

Validates that SQL queries (Role matching, PostGIS spatial ST_Contains, permission lookups)
and dispatch persistence work seamlessly against real PostgreSQL and PostGIS.
"""

import uuid
from datetime import UTC, datetime

import pytest
from geoalchemy2.elements import WKTElement
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.core.permissions import Perm
from app.models.auth import User
from app.models.geo import Station
from app.models.notification import Notification
from app.models.rbac import (
    Permission,
    Role,
    RolePermissionAssign,
    UserPermissionAssign,
    UserRoleAssign,
)
from app.models.team import Team, TeamZone, TeamZoneAssign
from app.services.notification_resolver import NotificationRecipientResolver
from app.services.notification_service import NotificationService
from tests.conftest import TEST_DB_URL


@pytest.mark.asyncio
async def test_resolve_team_admin_real_db(db: AsyncSession):
    """Verify resolve_team_admin finds users with Role.name == 'admin' in the given team."""
    team = Team(name="花蓮救災隊", type="ngo", status="active")
    db.add(team)
    await db.flush()
    team_id = team.uuid

    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    db.add_all([admin_role, member_role])
    await db.flush()

    alice_admin = User(name="Alice 隊長")
    bob_member = User(name="Bob 隊員")
    db.add_all([alice_admin, bob_member])
    await db.flush()

    alice_id = alice_admin.uuid
    bob_id = bob_member.uuid

    # Membership is the grant, not a column on users (ADR-072/073): the team lives on the
    # UserRoleAssign row.
    db.add_all(
        [
            UserRoleAssign(user_uuid=alice_id, role_uuid=admin_role.uuid, team_uuid=team_id),
            UserRoleAssign(user_uuid=bob_id, role_uuid=member_role.uuid, team_uuid=team_id),
        ]
    )
    await db.commit()

    admins = await NotificationRecipientResolver.resolve_team_admin(db, team_uuid=team_id)
    assert admins == [str(alice_id)]


@pytest.mark.asyncio
async def test_a_soft_deleted_team_has_no_admins_to_notify(db: AsyncSession):
    """A deleted team's former admins hear nothing, whatever still points at the team.

    A station still carrying a deleted team reads as unassigned (ADR-285 decision 8), so
    unassigning or reassigning it must not tell that team it lost the station.
    """
    team = Team(name="已解散隊", type="ngo", status="active", delete_at=datetime.now(UTC))
    admin_role = Role(name="admin", kind="team")
    former_admin = User(name="Former 隊長")
    db.add_all([team, admin_role, former_admin])
    await db.flush()
    db.add(UserRoleAssign(user_uuid=former_admin.uuid, role_uuid=admin_role.uuid, team_uuid=team.uuid))
    team_id = team.uuid
    await db.commit()

    assert await NotificationRecipientResolver.resolve_team_admin(db, team_uuid=team_id) == []


@pytest.mark.asyncio
async def test_resolve_team_skips_a_soft_deleted_team(db: AsyncSession):
    """A soft-deleted team has no members to tell, the same as resolve_team_admin.

    A station or zone still pointing at a deleted team reads as unassigned (ADR-285 decision 8),
    so reassigning it away must notify none of that team's former members — neither admin nor
    plain member.
    """
    team = Team(name="已解散隊", type="ngo", status="active", delete_at=datetime.now(UTC))
    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    former_admin, former_member = User(name="Former 隊長"), User(name="Former 隊員")
    db.add_all([team, admin_role, member_role, former_admin, former_member])
    await db.flush()
    db.add_all(
        [
            UserRoleAssign(user_uuid=former_admin.uuid, role_uuid=admin_role.uuid, team_uuid=team.uuid),
            UserRoleAssign(user_uuid=former_member.uuid, role_uuid=member_role.uuid, team_uuid=team.uuid),
        ]
    )
    team_id = team.uuid
    await db.commit()

    assert await NotificationRecipientResolver.resolve_team(db, team_uuid=team_id) == []


@pytest.mark.asyncio
async def test_resolve_team_skips_a_suspended_team(db: AsyncSession):
    """A suspended team cannot be assigned work or act on it, so its members are not notified.

    Shared by every assignment path (zone assign/unassign in area.py, station assign/unassign and
    station status in station.py), since all resolve recipients through resolve_team — neither the
    admin nor a plain member of a `status != 'active'` team hears an assignment.
    """
    team = Team(name="停權隊", type="ngo", status="suspended")
    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    admin_user, member_user = User(name="停權隊長"), User(name="停權隊員")
    db.add_all([team, admin_role, member_role, admin_user, member_user])
    await db.flush()
    db.add_all(
        [
            UserRoleAssign(user_uuid=admin_user.uuid, role_uuid=admin_role.uuid, team_uuid=team.uuid),
            UserRoleAssign(user_uuid=member_user.uuid, role_uuid=member_role.uuid, team_uuid=team.uuid),
        ]
    )
    team_id = team.uuid
    await db.commit()

    assert await NotificationRecipientResolver.resolve_team(db, team_uuid=team_id) == []


@pytest.mark.asyncio
async def test_station_notices_go_to_gov_and_the_team_the_station_is_assigned_to(db: AsyncSession):
    """Gov staff plus the whole team running the station — not whoever's zone covers it.

    The running team's plain members hear it now, not only its admins (resolve_team), matching
    station assignment. ADR-285 decision 10: stations left the zone model, so the zone's team is
    exactly the one that must NOT be told any more. The zone below covers the station on purpose,
    and a user with no team grant is told nothing.
    """
    gov_team = Team(name="花蓮縣應變中心", type="gov", status="active")
    running_team = Team(name="慈濟搜救隊", type="ngo", status="active")
    zone_team = Team(name="紅十字會", type="ngo", status="active")
    db.add_all([gov_team, running_team, zone_team])
    await db.flush()

    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    gov_user = User(name="Charlie 政府專員")
    running_admin = User(name="Alice 營運隊長")
    running_member = User(name="Bob 營運隊員")
    zone_admin = User(name="Dora 責任區隊長")
    no_team_user = User(name="Eve 無團隊")
    db.add_all([admin_role, member_role, gov_user, running_admin, running_member, zone_admin, no_team_user])
    await db.flush()
    gov_uid, running_admin_uid = gov_user.uuid, running_admin.uuid
    running_member_uid, zone_admin_uid = running_member.uuid, zone_admin.uuid

    # Membership is the grant (ADR-072/073): a user with no grant belongs to no team.
    db.add_all(
        [
            UserRoleAssign(user_uuid=gov_uid, role_uuid=member_role.uuid, team_uuid=gov_team.uuid),
            UserRoleAssign(
                user_uuid=running_admin_uid, role_uuid=admin_role.uuid, team_uuid=running_team.uuid
            ),
            UserRoleAssign(
                user_uuid=running_member_uid, role_uuid=member_role.uuid, team_uuid=running_team.uuid
            ),
            UserRoleAssign(user_uuid=zone_admin_uid, role_uuid=admin_role.uuid, team_uuid=zone_team.uuid),
        ]
    )
    polygon_wkt = "SRID=4326;POLYGON((121.5 23.9, 121.7 23.9, 121.7 24.1, 121.5 24.1, 121.5 23.9))"
    team_zone = TeamZone(name="第一搜救責任區", geometry=WKTElement(polygon_wkt, srid=4326))
    db.add(team_zone)
    await db.flush()
    db.add(TeamZoneAssign(team_uuid=zone_team.uuid, zone_uuid=team_zone.uuid, assigned_by=str(gov_uid)))

    station = Station(
        name="吉安國小收容中心",
        geometry=WKTElement("SRID=4326;POINT(121.6 23.99)", srid=4326),
        team_uuid=running_team.uuid,
    )
    db.add(station)
    # Read the PK after flush but before commit: the session expires attributes on commit
    # (matching app/db/session.py), so touching them afterwards would need a reload.
    await db.flush()
    station_id = station.uuid
    await db.commit()

    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, station_uuid=station_id)

    assert sorted(recipients) == sorted([str(gov_uid), str(running_admin_uid), str(running_member_uid)])


@pytest.mark.asyncio
async def test_a_station_of_a_soft_deleted_team_notifies_gov_only(db: AsyncSession):
    """A station still pointing at a deleted team reads as unassigned, so only Gov is told.

    resolve_team excludes the soft-deleted team, so none of its former members — admin or plain
    member — hear the station's status change.
    """
    gov_team = Team(name="花蓮縣應變中心", type="gov", status="active")
    gone_team = Team(name="已解散隊", type="ngo", status="active", delete_at=datetime.now(UTC))
    db.add_all([gov_team, gone_team])
    await db.flush()

    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    gov_user = User(name="Charlie 政府專員")
    former_admin = User(name="Former 隊長")
    former_member = User(name="Former 隊員")
    db.add_all([admin_role, member_role, gov_user, former_admin, former_member])
    await db.flush()
    gov_uid = gov_user.uuid
    db.add_all(
        [
            UserRoleAssign(user_uuid=gov_uid, role_uuid=member_role.uuid, team_uuid=gov_team.uuid),
            UserRoleAssign(user_uuid=former_admin.uuid, role_uuid=admin_role.uuid, team_uuid=gone_team.uuid),
            UserRoleAssign(
                user_uuid=former_member.uuid, role_uuid=member_role.uuid, team_uuid=gone_team.uuid
            ),
        ]
    )
    station = Station(
        name="失聯站",
        geometry=WKTElement("SRID=4326;POINT(121.6 23.99)", srid=4326),
        team_uuid=gone_team.uuid,
    )
    db.add(station)
    await db.flush()
    station_id = station.uuid
    await db.commit()

    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, station_uuid=station_id)

    assert recipients == [str(gov_uid)]


@pytest.mark.asyncio
async def test_a_station_of_a_suspended_team_notifies_gov_only(db: AsyncSession):
    """A suspended team's members are not told of their station's status change; Gov still is.

    The team is live (not soft-deleted) but `status != 'active'`, so resolve_team drops it — the
    station-team segment contributes nobody while Gov keeps its notice.
    """
    gov_team = Team(name="花蓮縣應變中心", type="gov", status="active")
    suspended_team = Team(name="停權隊", type="ngo", status="suspended")
    db.add_all([gov_team, suspended_team])
    await db.flush()

    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    gov_user = User(name="Charlie 政府專員")
    sus_admin = User(name="停權隊長")
    sus_member = User(name="停權隊員")
    db.add_all([admin_role, member_role, gov_user, sus_admin, sus_member])
    await db.flush()
    gov_uid = gov_user.uuid
    db.add_all(
        [
            UserRoleAssign(user_uuid=gov_uid, role_uuid=member_role.uuid, team_uuid=gov_team.uuid),
            UserRoleAssign(
                user_uuid=sus_admin.uuid, role_uuid=admin_role.uuid, team_uuid=suspended_team.uuid
            ),
            UserRoleAssign(
                user_uuid=sus_member.uuid, role_uuid=member_role.uuid, team_uuid=suspended_team.uuid
            ),
        ]
    )
    station = Station(
        name="停權隊的站",
        geometry=WKTElement("SRID=4326;POINT(121.6 23.99)", srid=4326),
        team_uuid=suspended_team.uuid,
    )
    db.add(station)
    await db.flush()
    station_id = station.uuid
    await db.commit()

    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, station_uuid=station_id)

    assert recipients == [str(gov_uid)]


@pytest.mark.asyncio
async def test_an_unassigned_station_notifies_gov_only(db: AsyncSession):
    """No team runs it, so nobody but Gov is told — even with a zone right over it."""
    gov_team = Team(name="花蓮縣應變中心", type="gov", status="active")
    zone_team = Team(name="紅十字會", type="ngo", status="active")
    admin_role = Role(name="admin", kind="team")
    gov_user = User(name="Charlie 政府專員")
    zone_admin = User(name="Dora 責任區隊長")
    db.add_all([gov_team, zone_team, admin_role, gov_user, zone_admin])
    await db.flush()
    gov_uid = gov_user.uuid
    db.add_all(
        [
            UserRoleAssign(user_uuid=gov_uid, role_uuid=admin_role.uuid, team_uuid=gov_team.uuid),
            UserRoleAssign(user_uuid=zone_admin.uuid, role_uuid=admin_role.uuid, team_uuid=zone_team.uuid),
        ]
    )
    polygon_wkt = "SRID=4326;POLYGON((121.5 23.9, 121.7 23.9, 121.7 24.1, 121.5 24.1, 121.5 23.9))"
    team_zone = TeamZone(name="第一搜救責任區", geometry=WKTElement(polygon_wkt, srid=4326))
    db.add(team_zone)
    await db.flush()
    db.add(TeamZoneAssign(team_uuid=zone_team.uuid, zone_uuid=team_zone.uuid, assigned_by=str(gov_uid)))
    station = Station(name="無人認領站", geometry=WKTElement("SRID=4326;POINT(121.6 23.99)", srid=4326))
    db.add(station)
    await db.flush()
    station_id = station.uuid
    await db.commit()

    recipients = await NotificationRecipientResolver.resolve_gov_and_station_team(db, station_uuid=station_id)

    assert recipients == [str(gov_uid)]


@pytest.mark.asyncio
async def test_resolve_permission_scope_filtering(db: AsyncSession):
    """Verify resolve_permission only returns users with non-none scopes."""
    # The migrations seed this permission; the test adds it when they have not.
    perm = await db.scalar(select(Permission).where(Permission.key == Perm.AI_DUP_REVIEW.value))
    if perm is None:
        perm = Permission(key=Perm.AI_DUP_REVIEW.value, description="AI 重複審核")
    # Platform-kind: this test is about scope filtering, not teams, and the grants below name
    # no team — which ck_ura_role_team_kind rejects for a team-kind role (ADR-073).
    role_valid = Role(name="admin", kind="platform")
    role_none = Role(name="guest", kind="platform")
    db.add_all([perm, role_valid, role_none])
    await db.flush()

    db.add_all(
        [
            RolePermissionAssign(role_uuid=role_valid.uuid, permission_uuid=perm.uuid, scope="all"),
            RolePermissionAssign(role_uuid=role_none.uuid, permission_uuid=perm.uuid, scope="none"),
        ]
    )
    await db.flush()

    user_with_grant = User(name="審核員 A")
    user_with_none = User(name="無權限者 B")
    user_direct_grant = User(name="個別授權者 C")
    db.add_all([user_with_grant, user_with_none, user_direct_grant])
    await db.flush()

    uid_grant = user_with_grant.uuid
    uid_none = user_with_none.uuid
    uid_direct = user_direct_grant.uuid

    db.add_all(
        [
            UserRoleAssign(user_uuid=uid_grant, role_uuid=role_valid.uuid),
            UserRoleAssign(user_uuid=uid_none, role_uuid=role_none.uuid),
            UserPermissionAssign(user_uuid=uid_direct, permission_uuid=perm.uuid, scope="own"),
        ]
    )
    await db.commit()

    recipients = await NotificationRecipientResolver.resolve_permission(db, Perm.AI_DUP_REVIEW.value)
    assert str(uid_grant) in recipients
    assert str(uid_direct) in recipients
    assert str(uid_none) not in recipients


@pytest.mark.asyncio
async def test_new_suggestion_notifies_only_reviewers_who_can_act(db: AsyncSession):
    """A new suggestion reaches reviewers whose grant covers the station, never the submitter.

    That is an `all` grant, a `team` grant (role or direct) for the station's team, or a gov
    team's `team` grant, which is widened for station.review (ADR-285).
    """
    from unittest.mock import AsyncMock, patch

    from app.services import suggestion as suggestion_service

    review = Permission(key=Perm.STATION_REVIEW.value)
    platform_reviewer_role = Role(name="data_auditor", kind="platform")
    team_reviewer_role = Role(name="admin", kind="team")
    own, other = Team(name="本隊", type="ngo"), Team(name="他隊", type="ngo")
    gov = Team(name="政府", type="gov")
    db.add_all([review, platform_reviewer_role, team_reviewer_role, own, other, gov])
    await db.flush()
    db.add_all(
        [
            RolePermissionAssign(
                role_uuid=platform_reviewer_role.uuid, permission_uuid=review.uuid, scope="all"
            ),
            RolePermissionAssign(
                role_uuid=team_reviewer_role.uuid, permission_uuid=review.uuid, scope="team"
            ),
        ]
    )

    users = [User(name=n) for n in ("稽核", "本隊", "他隊", "政府", "直授", "投稿")]
    db.add_all(users)
    await db.flush()
    ids = {u.name: u.uuid for u in users}
    db.add_all(
        [
            UserRoleAssign(user_uuid=ids["稽核"], role_uuid=platform_reviewer_role.uuid),
            UserRoleAssign(user_uuid=ids["投稿"], role_uuid=platform_reviewer_role.uuid),
            UserRoleAssign(user_uuid=ids["本隊"], role_uuid=team_reviewer_role.uuid, team_uuid=own.uuid),
            UserRoleAssign(user_uuid=ids["他隊"], role_uuid=team_reviewer_role.uuid, team_uuid=other.uuid),
            UserRoleAssign(user_uuid=ids["政府"], role_uuid=team_reviewer_role.uuid, team_uuid=gov.uuid),
            UserPermissionAssign(
                user_uuid=ids["直授"], permission_uuid=review.uuid, scope="team", team_uuid=own.uuid
            ),
        ]
    )
    station = Station(
        name="站", geometry=WKTElement("SRID=4326;POINT(121.42 23.66)", srid=4326), team_uuid=own.uuid
    )
    db.add(station)
    await db.flush()
    station_id = station.uuid
    await db.commit()

    with patch("app.services.suggestion.require_scope", new_callable=AsyncMock):
        # The second submit only edits the first's pending row, so it notifies nobody again.
        for new_value in ("新站名", "新站名2"):
            # Reload each time: the previous submit's commit expired the user.
            submitter_obj = await db.get(User, ids["投稿"], populate_existing=True)
            await suggestion_service.create_station_suggestion(
                db,
                actor=submitter_obj,
                target_type="station",
                target_uuid=str(station_id),
                field_name="name",
                new_value=new_value,
                comment=None,
            )

    notified = (
        (
            await db.execute(
                select(Notification.recipient_uuid).where(Notification.type == "station_suggestion_created")
            )
        )
        .scalars()
        .all()
    )
    assert sorted(notified) == sorted([ids["稽核"], ids["本隊"], ids["政府"], ids["直授"]])


@pytest.mark.asyncio
async def test_new_suggestion_reaches_gov_members_but_not_ngo_members(db: AsyncSession):
    """BE-RBAC-3 B3: the team role `member` reviews station suggestions for gov teams only.

    So a new suggestion is told to an active gov team's members (any station, gov widening), but not
    to the members of the NGO team that runs the station, nor to a suspended gov team's members:
    the notice follows who can review, as resolve_scope decides it. The NGO team's admin still hears.
    """
    from app.services.notification_resolver import NotificationRecipientResolver

    review = Permission(key=Perm.STATION_REVIEW.value)
    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    ngo = Team(name="負責的NGO", type="ngo")
    gov = Team(name="縣府", type="gov")
    suspended_gov = Team(name="停權的縣府", type="gov", status="suspended")
    db.add_all([review, admin_role, member_role, ngo, gov, suspended_gov])
    await db.flush()
    db.add_all(
        [
            RolePermissionAssign(role_uuid=admin_role.uuid, permission_uuid=review.uuid, scope="team"),
            RolePermissionAssign(role_uuid=member_role.uuid, permission_uuid=review.uuid, scope="team"),
        ]
    )
    users = [User(name=n) for n in ("NGO管理員", "NGO成員", "政府成員", "停權政府成員")]
    db.add_all(users)
    await db.flush()
    ids = {u.name: str(u.uuid) for u in users}
    db.add_all(
        [
            UserRoleAssign(user_uuid=ids["NGO管理員"], role_uuid=admin_role.uuid, team_uuid=ngo.uuid),
            UserRoleAssign(user_uuid=ids["NGO成員"], role_uuid=member_role.uuid, team_uuid=ngo.uuid),
            UserRoleAssign(user_uuid=ids["政府成員"], role_uuid=member_role.uuid, team_uuid=gov.uuid),
            UserRoleAssign(
                user_uuid=ids["停權政府成員"], role_uuid=member_role.uuid, team_uuid=suspended_gov.uuid
            ),
        ]
    )
    station = Station(
        name="站", geometry=WKTElement("SRID=4326;POINT(121.42 23.66)", srid=4326), team_uuid=ngo.uuid
    )
    db.add(station)
    await db.flush()

    recipients = await NotificationRecipientResolver.resolve_permission(
        db, Perm.STATION_REVIEW.value, station_uuid=station.uuid
    )

    assert sorted(recipients) == sorted([ids["NGO管理員"], ids["政府成員"]])


@pytest.mark.asyncio
async def test_zone_notices_store_the_zone_and_the_team(db: AsyncSession):
    """Assigning and removing a team zone each tell the whole team, naming the zone and the team.

    Every member of the team hears it now, not only its admins (resolve_team), and a user with no
    role in the team is not told.
    """
    from unittest.mock import AsyncMock, patch

    from app.services import area as area_service

    admin_role = Role(name="admin", kind="team")
    member_role = Role(name="member", kind="team")
    joining = Team(name="光復救援隊", type="ngo", status="active")
    leaving = Team(name="鳳林救援隊", type="ngo", status="active")
    joining_admin, leaving_admin, assigner = User(name="甲隊長"), User(name="乙隊長"), User(name="政府專員")
    joining_member, leaving_member = User(name="甲隊員"), User(name="乙隊員")
    outsider = User(name="路人")  # no role in either team: resolve_team must leave them out
    db.add_all(
        [
            admin_role,
            member_role,
            joining,
            leaving,
            joining_admin,
            leaving_admin,
            assigner,
            joining_member,
            leaving_member,
            outsider,
        ]
    )
    await db.flush()
    polygon_wkt = "SRID=4326;POLYGON((121.5 23.9, 121.7 23.9, 121.7 24.1, 121.5 24.1, 121.5 23.9))"
    zone = TeamZone(name="大平村", geometry=WKTElement(polygon_wkt, srid=4326))
    db.add(zone)
    await db.flush()
    db.add_all(
        [
            UserRoleAssign(user_uuid=joining_admin.uuid, role_uuid=admin_role.uuid, team_uuid=joining.uuid),
            UserRoleAssign(user_uuid=joining_member.uuid, role_uuid=member_role.uuid, team_uuid=joining.uuid),
            UserRoleAssign(user_uuid=leaving_admin.uuid, role_uuid=admin_role.uuid, team_uuid=leaving.uuid),
            UserRoleAssign(user_uuid=leaving_member.uuid, role_uuid=member_role.uuid, team_uuid=leaving.uuid),
            TeamZoneAssign(team_uuid=leaving.uuid, zone_uuid=zone.uuid, assigned_by=str(assigner.uuid)),
        ]
    )
    zone_id, joining_id, leaving_id, assigner_id = zone.uuid, joining.uuid, leaving.uuid, assigner.uuid
    joining_admin_id, joining_member_id = joining_admin.uuid, joining_member.uuid
    leaving_admin_id, leaving_member_id = leaving_admin.uuid, leaving_member.uuid
    outsider_id = outsider.uuid
    await db.commit()

    with (
        patch("app.services.area.require_scope", new_callable=AsyncMock),
        patch("app.services.area._require_gov_zone_authority", new_callable=AsyncMock),
    ):
        actor = await db.get(User, assigner_id, populate_existing=True)
        await area_service.assign_zone_to_team(
            db, actor=actor, zone_uuid=str(zone_id), team_uuid=str(joining_id)
        )
        actor = await db.get(User, assigner_id, populate_existing=True)
        await area_service.remove_zone_from_team(
            db, actor=actor, zone_uuid=str(zone_id), team_uuid=str(leaving_id)
        )

    sent = dict((await db.execute(select(Notification.type, Notification.params))).all())
    assert sent == {
        "zone_assigned": {
            "zone_name": "大平村",
            "team_name": "光復救援隊",
            "team_uuid": str(joining_id),
            "zone_uuid": str(zone_id),
        },
        "zone_unassigned": {
            "zone_name": "大平村",
            "team_name": "鳳林救援隊",
            "team_uuid": str(leaving_id),
            "zone_uuid": str(zone_id),
        },
    }

    rows = (await db.execute(select(Notification.type, Notification.recipient_uuid))).all()
    recipients_by_type: dict[str, set[str]] = {}
    for notice_type, recipient in rows:
        recipients_by_type.setdefault(notice_type, set()).add(str(recipient))
    assert recipients_by_type == {
        "zone_assigned": {str(joining_admin_id), str(joining_member_id)},
        "zone_unassigned": {str(leaving_admin_id), str(leaving_member_id)},
    }
    # The user with no role in either team is told nothing — the denied half of the rule.
    assert str(outsider_id) not in recipients_by_type["zone_assigned"]
    assert str(outsider_id) not in recipients_by_type["zone_unassigned"]


@pytest.mark.asyncio
async def test_notification_dispatch_persists_across_sessions(db: AsyncSession):
    """Verify notifications dispatched are committed and persist after the session is closed."""
    recipient = User(name="Recipient User")
    actor = User(name="Actor User")
    db.add_all([recipient, actor])
    await db.flush()

    rec_id = recipient.uuid
    act_id = actor.uuid
    await db.commit()

    notifs = await NotificationService.dispatch(
        db=db,
        event_type="zone_assigned",
        title="⚠️ 【緊急】新工作分區指派",
        body="您的團隊已獲指派責任分區。",
        params={"zone_name": "大平村", "team_name": "光復救援隊", "team_uuid": None, "zone_uuid": None},
        priority="urgent",
        actor_uuid=act_id,
        ref_type="work_zone",
        ref_uuid=uuid.uuid4(),
        explicit_recipients=[rec_id],
    )
    assert len(notifs) == 1
    # dispatch() commits, so the objects it returns are expired — refresh before reading.
    await db.refresh(notifs[0])
    notif_uuid = notifs[0].uuid

    # 模擬連線結束，建立全新的 Engine 與 Session 查詢真實資料庫
    test_engine = create_async_engine(TEST_DB_URL, echo=False)
    session_factory = sessionmaker(test_engine, class_=AsyncSession, expire_on_commit=False)

    async with session_factory() as fresh_db:
        result = await fresh_db.execute(select(Notification).where(Notification.uuid == notif_uuid))
        persisted = result.scalars().first()
        assert persisted is not None, "Notification must be committed and visible in a fresh DB session"
        assert persisted.recipient_uuid == rec_id
        assert persisted.actor_uuid == act_id
        assert persisted.priority == "urgent"
        assert persisted.read is False
        assert persisted.created_at is not None

    await test_engine.dispose()


@pytest.mark.asyncio
async def test_add_team_member_returns_usable_object_after_dispatch(db: AsyncSession):
    """A mutation that dispatches a notification must still hand back a readable object.

    Regression test: `dispatch()` commits, and sessions run with expire_on_commit=True
    (app/db/session.py), so every ORM object the caller still holds is expired at that
    point. `add_team_member` used to read `team.name` inside the dispatch arguments and
    return `target` straight after — both raised MissingGreenlet in async, 500ing
    POST /api/v1/admin/teams/{uuid}/members. This asserts the whole path the endpoint
    walks, including the attribute reads it performs on the return value.
    """
    from unittest.mock import AsyncMock, patch

    from app.services import admin as admin_service

    team = Team(name="慈濟基金會-花蓮聯絡處", type="ngo", status="active")
    role = Role(name="member", kind="team")
    db.add_all([team, role])
    await db.flush()
    team_id = team.uuid
    await db.commit()

    actor = User(name="Coordinator")
    target = User(name="新志工小明")
    db.add_all([actor, target])
    await db.flush()
    actor_id, target_id = actor.uuid, target.uuid
    await db.commit()

    actor_obj = await db.get(User, actor_id)
    with patch("app.services.admin.require_scope", new_callable=AsyncMock):
        returned = await admin_service.add_team_member(
            db,
            actor=actor_obj,
            team_uuid=str(team_id),
            user_uuid=str(target_id),
            team_role_name="member",
        )

    # Exactly what app/api/v1/endpoints/admin.py does with the return value — it reads the
    # uuid and takes the team from the path, so that is what the regression guard covers.
    assert returned.uuid == target_id
    # A non-PK read as well: expire_on_commit means any attribute can trigger the reload
    # that used to raise MissingGreenlet, and the PK alone is the weakest possible probe.
    assert returned.name == "新志工小明"

    # Membership is the grant now (ADR-072/073), not a column on the user, so that is where
    # "did they actually join" is asserted.
    membership = (
        await db.execute(
            select(UserRoleAssign).where(
                UserRoleAssign.user_uuid == target_id,
                UserRoleAssign.team_uuid == team_id,
            )
        )
    ).scalar_one()
    assert membership.team_uuid == team_id

    # And the notification itself landed.
    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == target_id,
                    Notification.type == "team_member_added",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1


async def _gov_recipient_and_shelter(db: AsyncSession) -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    """Seed a Gov user, a shelter station, and a `beds_available` property on it.

    Returns (gov_user_uuid, station_uuid, property_uuid). The Gov user is the expected
    recipient of `resource_station_updated` (resolve_gov_and_station_team, §Q7).
    """
    from app.models.station_property import StationProperty

    gov_team = Team(name="光復鄉公所", type="gov", status="active")
    db.add(gov_team)
    await db.flush()

    gov_member_role = Role(name="member", kind="team")
    db.add(gov_member_role)
    await db.flush()

    gov_user = User(name="Gov 情資專員")
    reporter = User(name="回報志工")
    db.add_all([gov_user, reporter])
    await db.flush()
    gov_uid, reporter_uid = gov_user.uuid, reporter.uuid
    # Belonging to the gov team is holding a team role in it (ADR-072/073).
    db.add(UserRoleAssign(user_uuid=gov_uid, role_uuid=gov_member_role.uuid, team_uuid=gov_team.uuid))
    await db.flush()

    station = Station(
        name="大進國小收容中心",
        type="shelter",
        geometry=WKTElement("SRID=4326;POINT(121.42 23.66)", srid=4326),
    )
    db.add(station)
    await db.flush()
    station_id = station.uuid

    prop = StationProperty(
        station_uuid=station_id,
        property_type="facility",
        property_name="beds_available",
        quantity=20,
        status="verified",
        weightings=1.0,
        created_by=str(reporter_uid),
    )
    db.add(prop)
    await db.flush()
    prop_id = prop.uuid
    await db.commit()
    return gov_uid, station_id, prop_id


@pytest.mark.asyncio
async def test_operational_property_update_notifies_gov(db: AsyncSession):
    """Changing an operational station property must fire `resource_station_updated`.

    The 7-field whitelist used to live in `update_station`, checking keys of the station
    mutation's `changes` dict. None of those names are columns on `stations` — every one
    of them is an EAV row in `station_properties` (Spec/Docs/mapping-stations.csv), so the
    branch was unreachable and no station update ever notified anyone. Beds dropping to
    zero is exactly the situational-awareness event the notification exists for.
    """
    from unittest.mock import AsyncMock, patch

    from app.services import station as station_service

    gov_uid, station_id, prop_id = await _gov_recipient_and_shelter(db)
    editor = User(name="站點管理員")
    db.add(editor)
    await db.flush()
    editor_id = editor.uuid
    await db.commit()

    editor_obj = await db.get(User, editor_id)
    with patch("app.services.station.require_scope", new_callable=AsyncMock):
        returned = await station_service.update_station_property(
            db, actor=editor_obj, uuid=str(prop_id), changes={"quantity": 0}
        )

    # The caller must still be able to read the object dispatch() left expired.
    assert returned.quantity == 0

    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == gov_uid,
                    Notification.type == "resource_station_updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1, "Gov staff must be notified when beds_available changes"
    assert str(rows[0].ref_uuid) == str(station_id), "Deep link must point at the station"
    assert rows[0].ref_type == "station"
    assert rows[0].params == {
        "station_name": "大進國小收容中心",
        "station_type": "shelter",
        "change": "status",
        "property_name": "beds_available",
        "station_uuid": str(station_id),
    }


@pytest.mark.asyncio
async def test_non_operational_property_update_is_silent(db: AsyncSession):
    """Static descriptors must not notify — only fast-changing operational values do.

    `pet_friendly` is a real configured shelter property (alembic a2a8e4d8c51d) but it
    describes the venue, not its live status. Notifying on it would add noise to the same
    Gov inbox that needs to see beds hitting zero.
    """
    from unittest.mock import AsyncMock, patch

    from app.models.station_property import StationProperty
    from app.services import station as station_service

    gov_uid, station_id, _ = await _gov_recipient_and_shelter(db)

    editor = User(name="站點管理員")
    db.add(editor)
    await db.flush()
    editor_id = editor.uuid

    static_prop = StationProperty(
        station_uuid=station_id,
        property_type="facility",
        property_name="pet_friendly",
        quantity=None,
        comment="false",
        status="verified",
        weightings=1.0,
        created_by=str(editor_id),
    )
    db.add(static_prop)
    await db.flush()
    static_prop_id = static_prop.uuid
    await db.commit()

    editor_obj = await db.get(User, editor_id)
    with patch("app.services.station.require_scope", new_callable=AsyncMock):
        await station_service.update_station_property(
            db, actor=editor_obj, uuid=str(static_prop_id), changes={"comment": "true"}
        )

    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == gov_uid,
                    Notification.type == "resource_station_updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert rows == [], "A static descriptor change must not notify"


@pytest.mark.asyncio
async def test_approved_suggestion_on_boolean_property_notifies_gov(db: AsyncSession):
    """Merging a suggestion that flips a Boolean operational value must notify Gov.

    Boolean/Enum property values live in `station_properties.comment`, which only the
    suggestion workflow can change, so a merge needs its own dispatch.
    """
    from unittest.mock import AsyncMock, patch

    from app.models.station_property import StationProperty, StationUpdateSuggestion
    from app.services import suggestion as suggestion_service

    gov_uid, station_id, _ = await _gov_recipient_and_shelter(db)

    reviewer = User(name="審核員")
    db.add(reviewer)
    await db.flush()
    reviewer_id = reviewer.uuid

    # A gas station property whose value is carried in `comment`, not `quantity`.
    prop = StationProperty(
        station_uuid=station_id,
        property_type="service",
        property_name="is_open",
        quantity=None,
        comment="true",
        status="verified",
        weightings=1.0,
        created_by=str(reviewer_id),
    )
    db.add(prop)
    await db.flush()
    prop_id = prop.uuid

    sugg = StationUpdateSuggestion(
        target_type="station_property",
        target_uuid=str(prop.uuid),
        field_name="comment",
        new_value="false",
        status="pending",
        created_by=str(reviewer_id),
    )
    db.add(sugg)
    await db.flush()
    sugg_id = sugg.uuid
    await db.commit()

    reviewer_obj = await db.get(User, reviewer_id)
    with patch("app.services.suggestion.require_scope", new_callable=AsyncMock):
        merge = await suggestion_service.merge_station_suggestions(
            db,
            actor=reviewer_obj,
            station_uuid=str(station_id),
            decisions=[suggestion_service.SuggestionDecision(str(prop_id), "comment", True, "false")],
        )

    # The endpoint reads the returned merge straight after; dispatch() committed.
    assert merge.status == "applied"
    assert (await db.get(StationUpdateSuggestion, sugg_id)).status == "approved"

    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == gov_uid,
                    Notification.type == "resource_station_updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1, "Approving an is_open change must notify Gov"
    assert str(rows[0].ref_uuid) == str(station_id)
    assert rows[0].params == {
        "station_name": "大進國小收容中心",
        "station_type": "shelter",
        "change": "status",
        "property_name": "is_open",
        "station_uuid": str(station_id),
    }


@pytest.mark.asyncio
async def test_rejected_suggestion_does_not_notify(db: AsyncSession):
    """A rejected suggestion changes nothing, so it must not notify."""
    from unittest.mock import AsyncMock, patch

    from app.models.station_property import StationProperty, StationUpdateSuggestion
    from app.services import suggestion as suggestion_service

    gov_uid, station_id, _ = await _gov_recipient_and_shelter(db)

    reviewer = User(name="審核員")
    db.add(reviewer)
    await db.flush()
    reviewer_id = reviewer.uuid

    prop = StationProperty(
        station_uuid=station_id,
        property_type="service",
        property_name="is_open",
        quantity=None,
        comment="true",
        status="verified",
        weightings=1.0,
        created_by=str(reviewer_id),
    )
    db.add(prop)
    await db.flush()
    prop_id = prop.uuid

    sugg = StationUpdateSuggestion(
        target_type="station_property",
        target_uuid=str(prop.uuid),
        field_name="comment",
        new_value="false",
        status="pending",
        created_by=str(reviewer_id),
    )
    db.add(sugg)
    await db.flush()
    sugg_id = sugg.uuid
    await db.commit()

    reviewer_obj = await db.get(User, reviewer_id)
    with patch("app.services.suggestion.require_scope", new_callable=AsyncMock):
        await suggestion_service.merge_station_suggestions(
            db,
            actor=reviewer_obj,
            station_uuid=str(station_id),
            decisions=[suggestion_service.SuggestionDecision(str(prop_id), "comment", False)],
            review_note="無法查證",
        )
    assert (await db.get(StationUpdateSuggestion, sugg_id)).status == "rejected"

    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == gov_uid,
                    Notification.type == "resource_station_updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert rows == [], "A rejected suggestion must not notify"


@pytest.mark.asyncio
async def test_rejected_property_edit_does_not_notify(db: AsyncSession):
    """Edits to a property already marked `rejected` must stay silent.

    station.contribute/station.edit are deliberately open, so anyone can keep editing
    discredited crowd data. Paging every Gov team member for it is noise.
    """
    from unittest.mock import AsyncMock, patch

    from app.models.station_property import StationProperty
    from app.services import station as station_service

    gov_uid, station_id, _ = await _gov_recipient_and_shelter(db)

    editor = User(name="投稿者")
    db.add(editor)
    await db.flush()
    editor_id = editor.uuid

    prop = StationProperty(
        station_uuid=station_id,
        property_type="facility",
        property_name="beds_available",
        quantity=999,
        status="rejected",
        weightings=1.0,
        created_by=str(editor_id),
    )
    db.add(prop)
    await db.flush()
    prop_id = prop.uuid
    await db.commit()

    editor_obj = await db.get(User, editor_id)
    with patch("app.services.station.require_scope", new_callable=AsyncMock):
        await station_service.update_station_property(
            db, actor=editor_obj, uuid=str(prop_id), changes={"quantity": 888}
        )

    rows = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.recipient_uuid == gov_uid,
                    Notification.type == "resource_station_updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert rows == [], "A rejected property's edits must not notify"


@pytest.mark.asyncio
async def test_urgent_notifications_sort_above_newer_ones(db: AsyncSession):
    """An urgent notification must outrank newer non-urgent ones in the panel.

    `zone_assigned` is the only urgent trigger and it is time-sensitive field-ops
    information. `createStation` — the highest-volume trigger, reachable by any logged-in
    account — used to be able to bury it, because the list was ordered by created_at alone.
    """
    from app.repositories.notification_repository import notification_repository

    recipient = User(name="收件人")
    db.add(recipient)
    await db.flush()
    rec_id = recipient.uuid
    await db.commit()

    # Oldest row is the urgent one; the two medium rows arrive after it.
    await NotificationService.dispatch(
        db,
        event_type="zone_assigned",
        title="⚠️ 【緊急】新工作分區指派",
        body="您的團隊已獲指派責任分區。",
        params={"zone_name": "大平村", "team_name": "光復救援隊", "team_uuid": None, "zone_uuid": None},
        priority="urgent",
        explicit_recipients=[rec_id],
    )
    for n in range(2):
        await NotificationService.dispatch(
            db,
            event_type="resource_station_updated",
            title=f"🏢 新建物資資源站 {n}",
            body="新建物資資源站。",
            params={
                "station_name": None,
                "station_type": None,
                "change": "created",
                "property_name": None,
                "station_uuid": None,
            },
            priority="medium",
            explicit_recipients=[rec_id],
        )

    rows = await notification_repository.list_for_recipient(db, recipient_uuid=rec_id)
    assert len(rows) == 3
    assert rows[0].priority == "urgent", "Urgent must lead even though it is the oldest row"
    # The rest keep pure recency order.
    assert [r.priority for r in rows[1:]] == ["medium", "medium"]
    assert rows[1].created_at >= rows[2].created_at
