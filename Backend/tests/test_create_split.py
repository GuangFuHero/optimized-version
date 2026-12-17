"""Ticket, station and ticket-task creation split into validate → insert → commit.

A deduplicated create must validate before the dedup check and insert without committing, so the
new row, its pair card and its audit row land in one transaction. `create_*` were kept for
batch import (ADR-299), which since ADR-398 validates and inserts itself; these tests still pin
that `create_*` keep their signature and behaviour.
"""

import inspect
import os

os.environ["ENV"] = "testing"

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.permissions import Perm
from app.models.auth import User
from app.models.geo import Station
from app.models.rbac import Permission, Role, RolePermissionAssign, UserRoleAssign
from app.models.request import Tickets
from app.models.secondary_location import SecondaryLocation
from app.models.ticket_task import TicketTask
from app.services import station as station_service
from app.services import ticket as ticket_service
from app.services.notification_service import NotificationService
from tests.conftest import acting_as, seed_disaster_types

pytestmark = pytest.mark.asyncio

POINT = {"type": "Point", "coordinates": [121.5601, 23.6701]}
ADDRESS = {"location_type": "address", "full_address": "花蓮縣光復鄉"}

# The keyword names `create_*` take, as batch import called them until ADR-398.
CREATE_TICKET_PARAMS = [
    "db", "actor", "geometry", "title", "description", "contact_name", "contact_email",
    "contact_phone", "priority", "task_type", "disaster_types",
    "person_trapped_reported", "immediate_danger_reported", "secondary_location",
    "building_map_uuid", "photo_urls",
]  # fmt: skip
CREATE_STATION_PARAMS = [
    "db", "actor", "geometry", "type", "name", "description", "op_hour", "level", "comment",
    "visibility", "contact_name", "contact_email", "contact_phone",
    "operational_status", "supply_status", "secondary_location",
]  # fmt: skip


async def _actor(db, *perms: Perm) -> User:
    """A user acting as one platform role holding `perms` at scope `all`."""
    user = User(name=f"split-{'-'.join(p.value for p in perms) or 'none'}")
    db.add(user)
    role = Role(name=f"role-{user.name}", kind="platform")
    db.add(role)
    await db.flush()
    for perm in perms:
        permission = Permission(key=perm.value)
        db.add(permission)
        await db.flush()
        db.add(RolePermissionAssign(role_uuid=role.uuid, permission_uuid=permission.uuid, scope="all"))
    db.add(UserRoleAssign(user_uuid=user.uuid, role_uuid=role.uuid))
    acting_as(user, role)  # before the commit expires `role`
    await seed_disaster_types(db)
    await db.commit()
    await db.refresh(user)
    return user


def _ticket_fields(**overrides) -> dict:
    fields = {
        "geometry": POINT,
        "title": "民生街三段淹水需要抽水機",
        "description": "一樓積水",
        "contact_name": "  王小明  ",
        "contact_email": None,
        "contact_phone": " 0912345678 ",
        "priority": "high",
        "task_type": "rescue",
        "disaster_types": ["flood"],
        "secondary_location": ADDRESS,
    }
    return fields | overrides


def _station_fields(**overrides) -> dict:
    fields = {
        "geometry": POINT,
        "type": "shelter",
        "name": "光復國小臨時收容所",
        "description": "可收容 200 人",
        "op_hour": "24h",
        "level": 1,
        "comment": None,
        "visibility": "public",
        "contact_name": "  李主任  ",
        "contact_phone": "0912345678",
        "secondary_location": ADDRESS,
    }
    return fields | overrides


async def _rows(db, model) -> int:
    return (await db.execute(select(func.count()).select_from(model))).scalar_one()


# --- tickets ---------------------------------------------------------------------------


async def test_validate_ticket_writes_nothing(db):
    """A validated ticket is a value, not a row."""
    actor = await _actor(db, Perm.TICKET_ADD)
    fields = await ticket_service.validate_ticket(db, actor=actor, **_ticket_fields())
    assert fields.values["contact_name"] == "王小明"  # normalized, ready to insert
    assert fields.values["disaster_types"] == ["flood"]
    assert fields.point == POINT
    assert fields.secondary_location["user_input_address"] == ADDRESS["full_address"]  # kept, and split
    assert (fields.secondary_location["county"], fields.secondary_location["town"]) == ("花蓮縣", "光復鄉")
    assert await _rows(db, Tickets) == 0
    assert await _rows(db, SecondaryLocation) == 0


@pytest.mark.parametrize(
    ("perms", "overrides", "error"),
    [
        ((), {}, HTTPException),  # no ticket.add
        ((Perm.TICKET_ADD,), {"geometry": {"type": "Polygon", "coordinates": []}}, ValueError),
        ((Perm.TICKET_ADD,), {"disaster_types": ["meteor"]}, ValueError),
        ((Perm.TICKET_ADD,), {"contact_phone": "9" * 51}, ValueError),
        ((Perm.TICKET_ADD,), {"contact_name": "   "}, ValueError),
        ((Perm.TICKET_ADD,), {"description": "水" * 301}, ValueError),
    ],
    ids=[
        "no-permission",
        "not-a-point",
        "unknown-disaster",
        "phone-too-long",
        "blank-name",
        "description-too-long",
    ],
)
async def test_validate_ticket_rejects_before_any_write(db, perms, overrides, error):
    """Every validation failure happens before anything is written."""
    actor = await _actor(db, *perms)
    with pytest.raises(error):
        await ticket_service.validate_ticket(db, actor=actor, **_ticket_fields(**overrides))
    await db.rollback()
    assert await _rows(db, Tickets) == 0


async def test_insert_ticket_leaves_the_commit_to_the_caller(db):
    """insert_ticket flushes (the uuid exists) but a rollback leaves no ticket and no address."""
    actor = await _actor(db, Perm.TICKET_ADD)
    fields = await ticket_service.validate_ticket(db, actor=actor, **_ticket_fields())
    ticket = await ticket_service.insert_ticket(db, actor=actor, fields=fields)
    assert ticket.uuid is not None
    await db.rollback()
    assert await _rows(db, Tickets) == 0
    assert await _rows(db, SecondaryLocation) == 0


async def test_create_ticket_behaves_as_before(db):
    """Stores normalized contacts, status pending and the address, and commits."""
    actor = await _actor(db, Perm.TICKET_ADD)
    actor_uuid = str(actor.uuid)
    ticket = await ticket_service.create_ticket(db, actor=actor, **_ticket_fields())
    ticket_uuid = ticket.uuid  # a rollback expires every loaded object
    await db.rollback()  # proves it was committed, not merely flushed
    stored = (await db.execute(select(Tickets).where(Tickets.uuid == ticket_uuid))).scalar_one()
    assert (stored.contact_name, stored.contact_phone) == ("王小明", "0912345678")
    assert (stored.status, stored.property_name, str(stored.created_by)) == ("pending", "request", actor_uuid)
    assert stored.disaster_types == ["flood"]
    address = (await db.execute(select(SecondaryLocation))).scalar_one()
    assert (str(address.geometry_uuid), address.county) == (str(stored.uuid), "花蓮縣")


async def test_create_ticket_keeps_its_signature():
    """Scripts call create_ticket by these keyword names (scripts/verify/history_timeline.py)."""
    assert list(inspect.signature(ticket_service.create_ticket).parameters) == CREATE_TICKET_PARAMS


# --- stations --------------------------------------------------------------------------


async def test_validate_station_writes_nothing(db):
    """A validated station is a value, not a row."""
    actor = await _actor(db, Perm.STATION_ADD)
    fields = await station_service.validate_station(db, actor=actor, **_station_fields())
    assert fields.values["contact_name"] == "李主任"
    assert fields.values["name"] == "光復國小臨時收容所"
    assert fields.point == POINT
    assert await _rows(db, Station) == 0


@pytest.mark.parametrize(
    ("perms", "overrides", "error"),
    [
        ((), {}, HTTPException),
        ((Perm.STATION_ADD,), {"geometry": {"type": "Point", "coordinates": [500, 500]}}, ValueError),
        ((Perm.STATION_ADD,), {"contact_email": "x" * 101}, ValueError),
    ],
    ids=["no-permission", "bad-coordinates", "email-too-long"],
)
async def test_validate_station_rejects_before_any_write(db, perms, overrides, error):
    """Every validation failure happens before anything is written."""
    actor = await _actor(db, *perms)
    with pytest.raises(error):
        await station_service.validate_station(db, actor=actor, **_station_fields(**overrides))
    await db.rollback()
    assert await _rows(db, Station) == 0


async def test_insert_station_leaves_the_commit_to_the_caller(db):
    """insert_station flushes but a rollback leaves no station and no address."""
    actor = await _actor(db, Perm.STATION_ADD)
    fields = await station_service.validate_station(db, actor=actor, **_station_fields())
    station = await station_service.insert_station(db, actor=actor, fields=fields)
    assert station.uuid is not None
    await db.rollback()
    assert await _rows(db, Station) == 0
    assert await _rows(db, SecondaryLocation) == 0


async def test_create_station_behaves_as_before_and_still_notifies(db, monkeypatch):
    """Stores the station, commits, and sends the resource_station_updated notice."""
    sent = []

    async def record(db_, **kwargs):
        sent.append(kwargs)

    monkeypatch.setattr(NotificationService, "dispatch", record)
    actor = await _actor(db, Perm.STATION_ADD)
    station = await station_service.create_station(db, actor=actor, **_station_fields())
    station_uuid = station.uuid  # a rollback expires every loaded object
    await db.rollback()  # proves it was committed, not merely flushed
    stored = (await db.execute(select(Station).where(Station.uuid == station_uuid))).scalar_one()
    assert (stored.contact_name, stored.operational_status) == ("李主任", "active")
    assert stored.status_changed_at is not None
    assert await _rows(db, SecondaryLocation) == 1
    assert [n["event_type"] for n in sent] == ["resource_station_updated"]
    assert sent[0]["ref_uuid"] == stored.uuid
    assert sent[0]["params"] == {
        "station_name": "光復國小臨時收容所",
        "station_type": "shelter",
        "change": "created",
        "property_name": None,
        "station_uuid": str(stored.uuid),
    }


async def test_create_station_keeps_its_signature():
    """Unchanged since batch import called it by these keyword names (ADR-299)."""
    assert list(inspect.signature(station_service.create_station).parameters) == CREATE_STATION_PARAMS


# --- ticket tasks --------------------------------------------------------------------

CREATE_TICKET_TASK_PARAMS = [
    "db", "actor", "ticket_uuid", "task_type", "task_name", "task_description", "quantity",
    "route_uuid",
]  # fmt: skip


def _task_fields(**overrides) -> dict:
    fields = {
        "task_type": "rescue",
        "task_name": "抽水",
        "task_description": "一樓積水",
        "quantity": 2,
        "route_uuid": None,
    }
    return fields | overrides


async def _existing_ticket_uuid(db, actor) -> str:
    ticket = await ticket_service.create_ticket(db, actor=actor, **_ticket_fields(secondary_location=None))
    return str(ticket.uuid)


async def test_validate_ticket_task_writes_nothing_and_needs_no_ticket(db):
    """Validation stands alone: a new ticket's tasks are validated before the ticket exists."""
    actor = await _actor(db, Perm.TICKET_ADD)
    fields = await ticket_service.validate_ticket_task(db, actor=actor, **_task_fields())
    # The actor's role is not the site's `user`, so the task is official.
    assert fields.values == {**_task_fields(), "source": "official"}
    assert await _rows(db, TicketTask) == 0


async def test_validate_ticket_task_needs_ticket_add(db):
    """The ticket.add permission check is part of validation."""
    actor = await _actor(db)
    with pytest.raises(HTTPException):
        await ticket_service.validate_ticket_task(db, actor=actor, **_task_fields())


async def test_insert_ticket_task_leaves_the_commit_to_the_caller(db):
    """Flushed (it has a uuid), not committed (a rollback removes it)."""
    actor = await _actor(db, Perm.TICKET_ADD)
    ticket_uuid = await _existing_ticket_uuid(db, actor)
    await db.refresh(actor)
    fields = await ticket_service.validate_ticket_task(db, actor=actor, **_task_fields())
    task = await ticket_service.insert_ticket_task(db, actor=actor, ticket_uuid=ticket_uuid, fields=fields)
    assert task.uuid is not None
    await db.rollback()
    assert await _rows(db, TicketTask) == 0


async def test_create_ticket_task_behaves_as_before(db):
    """Stores the task and commits; a missing ticket raises 'Ticket not found'."""
    actor = await _actor(db, Perm.TICKET_ADD, Perm.TICKET_EDIT)
    ticket_uuid = await _existing_ticket_uuid(db, actor)
    await db.refresh(actor)
    actor_uuid = str(actor.uuid)
    task = await ticket_service.create_ticket_task(db, actor=actor, ticket_uuid=ticket_uuid, **_task_fields())
    task_uuid = task.uuid
    await db.rollback()
    stored = (await db.execute(select(TicketTask).where(TicketTask.uuid == task_uuid))).scalar_one()
    assert (str(stored.ticket_uuid), stored.task_name, stored.quantity, str(stored.created_by)) == (
        ticket_uuid, "抽水", 2, actor_uuid,
    )  # fmt: skip
    assert stored.status == "pending"

    await db.refresh(actor)
    with pytest.raises(ValueError, match="Ticket not found"):
        await ticket_service.create_ticket_task(
            db, actor=actor, ticket_uuid="00000000-0000-0000-0000-000000000000", **_task_fields()
        )


async def test_create_ticket_task_keeps_its_signature():
    """Batch import and the resolver call it by these names."""
    assert list(inspect.signature(ticket_service.create_ticket_task).parameters) == CREATE_TICKET_TASK_PARAMS
