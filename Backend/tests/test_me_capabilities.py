"""`/users/me` lists what the active identity passes checkpoint 1 for (PR #79).

Roles come straight from `scripts/seed_rbac.py`, so the expectations are the grants production
holds rather than a hand-written restatement of them.
"""

from datetime import UTC, datetime
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from sqlalchemy import event, select

from app.core.permissions import (
    GOV_MEMBER_ONLY_PERMS,
    GOV_TEAM_ONLY_PERMS,
    GOV_TEAM_ROLE_ONLY_PERMS,
    PUBLIC_PERMS,
    Perm,
)
from app.models.auth import User
from app.models.rbac import (
    Permission,
    Role,
    RolePermissionAssign,
    UserPermissionAssign,
    UserRoleAssign,
)
from app.models.team import Team
from app.services import authz
from scripts.seed_rbac import ROLES_DATA
from tests.conftest import acting_as, auth_headers_for

pytestmark = pytest.mark.asyncio

SITE = {"X-WG-Realm": "site"}
GRANTS = {spec["name"]: spec["permissions"] for spec in ROLES_DATA}


async def _permission(db, perm: Perm) -> Permission:
    """Fetch or create the permission row for a seeded grant."""
    found = (await db.execute(select(Permission).where(Permission.key == perm.value))).scalar_one_or_none()
    if found is None:
        found = Permission(key=perm.value)
        db.add(found)
        await db.flush()
    return found


async def _seed_role(db, name: str) -> Role:
    """`name` with exactly the grants seed_rbac.py gives it; reused when it already exists."""
    spec = next(spec for spec in ROLES_DATA if spec["name"] == name)
    grants = spec["permissions"]
    assert isinstance(grants, dict)
    role = (await db.execute(select(Role).where(Role.name == name))).scalars().first()
    if role is None:
        role = Role(name=name, kind=spec["kind"])
        db.add(role)
        await db.flush()
    for perm, scope in grants.items():
        permission = await _permission(db, perm)
        db.add(RolePermissionAssign(role_uuid=role.uuid, permission_uuid=permission.uuid, scope=scope))
    await db.flush()
    return role


async def _acting(db, role: Role, team: Team | None = None) -> User:
    """Assign and activate one identity on a new account."""
    user = User(name=f"{role.name} 帳號")
    db.add(user)
    await db.flush()
    db.add(
        UserRoleAssign(
            user_uuid=user.uuid,
            role_uuid=role.uuid,
            team_uuid=team.uuid if team is not None else None,
        )
    )
    await db.flush()
    return acting_as(user, role, team)


async def test_super_admin_lists_everything_the_seed_grants_it(db):
    """Every Perm but role_request.add, which is the citizen's alone."""
    actor = await _acting(db, await _seed_role(db, "super_admin"))

    capabilities = await authz.capabilities(actor, db)

    assert [perm for perm in Perm if perm not in capabilities] == [Perm.ROLE_REQUEST_ADD]
    # A platform identity is never fenced by the gov-team rule.
    assert set(capabilities) >= GOV_TEAM_ONLY_PERMS


async def test_data_auditor_reviews_duplicates_but_cannot_revoke_others_verdicts(db):
    """ADR-337/342: the auditor works the AI 重複審核 queue; undoing others' verdicts is super_admin's."""
    actor = await _acting(db, await _seed_role(db, "data_auditor"))

    capabilities = set(await authz.capabilities(actor, db))

    assert {Perm.AI_DUP_VIEW, Perm.AI_DUP_REVIEW} <= capabilities
    assert Perm.AI_DUP_REVOKE not in capabilities


AI_DUP_PERMS = {Perm.AI_DUP_VIEW, Perm.AI_DUP_REVIEW, Perm.AI_DUP_REVOKE}


@pytest.mark.parametrize("role_name", sorted(set(GRANTS) - {"super_admin", "data_auditor"}))
async def test_no_other_seeded_role_touches_the_duplicate_queue(role_name):
    """Only super_admin and data_auditor see the AI 重複審核 page (DEDUP-008)."""
    assert not AI_DUP_PERMS & set(GRANTS[role_name])


@pytest.mark.parametrize("role_name", ["admin", "member"])
@pytest.mark.parametrize(
    ("team_type", "team_status", "fenced"),
    [("gov", "active", False), ("ngo", "active", True), ("gov", "suspended", True)],
    ids=["active-gov", "ngo", "suspended-gov"],
)
async def test_gov_only_capabilities_answer_as_require_gov_team_does(
    db, role_name, team_type, team_status, fenced
):
    """The seed gives every team admin (and member) the gov-only capabilities; the fence decides."""
    team = Team(name="隊", type=team_type, status=team_status)
    db.add(team)
    await db.flush()
    actor = await _acting(db, await _seed_role(db, role_name), team)
    held = GOV_TEAM_ONLY_PERMS & set(GRANTS[role_name])
    assert held, "the seed no longer grants this role any gov-only capability"

    capabilities = set(await authz.capabilities(actor, db))

    assert capabilities & GOV_TEAM_ONLY_PERMS == (set() if fenced else held)
    assert {Perm.STATION_ADD, Perm.TICKET_ADD} <= capabilities  # nothing else is fenced
    if fenced:
        with pytest.raises(HTTPException):
            await authz.require_gov_team(db, actor, detail="fenced")
    else:
        await authz.require_gov_team(db, actor, detail="fenced")


@pytest.mark.parametrize(
    ("role_name", "team_type", "team_status", "expected"),
    [
        # Gov members work as gov admins do (BE-RBAC-3 B3): every GOV_MEMBER_ONLY capability.
        ("member", "gov", "active", GOV_MEMBER_ONLY_PERMS),
        # NGO members hold none of them; neither does a suspended gov team's member.
        ("member", "ngo", "active", frozenset()),
        ("member", "gov", "suspended", frozenset()),
        # The fence is the member's alone: an NGO admin keeps import, export, review and zone view.
        # Drawing and assigning zones stay gov-only for every team role (GOV_TEAM_ONLY_PERMS).
        ("admin", "ngo", "active", GOV_MEMBER_ONLY_PERMS - GOV_TEAM_ONLY_PERMS),
        ("admin", "gov", "active", GOV_MEMBER_ONLY_PERMS),
    ],
    ids=["gov-member", "ngo-member", "suspended-gov-member", "ngo-admin", "gov-admin"],
)
async def test_gov_member_only_capabilities_follow_role_and_team_type(
    db, role_name, team_type, team_status, expected
):
    """Import, export, the station review queue, 互助地圖 and 開啟空間: gov members yes, NGO members no."""
    assert set(GRANTS["member"]) >= GOV_MEMBER_ONLY_PERMS, "the seed no longer grants member all of them"
    team = Team(name="隊", type=team_type, status=team_status)
    db.add(team)
    await db.flush()
    actor = await _acting(db, await _seed_role(db, role_name), team)

    capabilities = set(await authz.capabilities(actor, db))

    assert capabilities & GOV_MEMBER_ONLY_PERMS == set(expected)
    if role_name == "member":
        # The member fence sits in resolve_scope, so every check refuses as the list does. (An NGO
        # admin's gov-only ones are refused later, by require_gov_team in the service.)
        for perm in GOV_MEMBER_ONLY_PERMS - expected:
            with pytest.raises(HTTPException):
                await authz.require_scope(actor, perm, db)


GOV_PUBLISHING = {Perm.ANN_PUBLISH, Perm.ANN_EDIT, Perm.PREDEP_PUBLISH, Perm.PREDEP_EDIT}


@pytest.mark.parametrize("role_name", ["admin", "member"])
async def test_the_seed_lets_every_team_role_publish_announcements_and_briefings_but_not_delete(role_name):
    """Team admins and members publish and close; deleting stays super_admin's (ADR-467)."""
    grants = GRANTS[role_name]

    assert {perm: grants.get(perm) for perm in GOV_PUBLISHING} == dict.fromkeys(GOV_PUBLISHING, "all")
    assert Perm.ANN_DELETE not in grants
    assert Perm.PREDEP_DELETE not in grants


async def test_the_fenced_capabilities_are_the_four_publishing_ones():
    """Publishing and closing announcements and the briefing; no delete among them."""
    assert GOV_TEAM_ROLE_ONLY_PERMS == GOV_PUBLISHING


@pytest.mark.parametrize("role_name", ["admin", "member"])
@pytest.mark.parametrize(
    ("team_type", "team_status", "deleted", "fenced"),
    [
        ("gov", "active", False, False),
        ("ngo", "active", False, True),
        ("gov", "suspended", False, True),
        ("gov", "active", True, True),
    ],
    ids=["active-gov", "ngo", "suspended-gov", "deleted-gov"],
)
async def test_publishing_capabilities_hold_for_gov_teams_only(
    db, role_name, team_type, team_status, deleted, fenced
):
    """A live, active gov team's admin and member publish announcements and briefings; others do not."""
    team = Team(
        name="隊", type=team_type, status=team_status, delete_at=datetime.now(UTC) if deleted else None
    )
    db.add(team)
    await db.flush()
    actor = await _acting(db, await _seed_role(db, role_name), team)

    capabilities = set(await authz.capabilities(actor, db))

    assert capabilities & GOV_TEAM_ROLE_ONLY_PERMS == (set() if fenced else GOV_TEAM_ROLE_ONLY_PERMS)
    assert Perm.ANN_VIEW_ADMIN in capabilities  # reading the admin page's announcements is not fenced
    # The fence sits in resolve_scope, so every check refuses as the list does.
    for perm in GOV_TEAM_ROLE_ONLY_PERMS:
        if fenced:
            with pytest.raises(HTTPException):
                await authz.require_scope(actor, perm, db)
        else:
            await authz.require_scope(actor, perm, db)


@pytest.mark.parametrize("role_name", ["admin", "member"])
async def test_a_direct_grant_lets_an_ngo_identity_publish(db, role_name):
    """Only the role's grant is fenced: a direct grant to an NGO account at /admin/rbac holds (ADR-073)."""
    team = Team(name="NGO", type="ngo")
    db.add(team)
    await db.flush()
    actor = await _acting(db, await _seed_role(db, role_name), team)
    publish = await _permission(db, Perm.ANN_PUBLISH)
    db.add(
        UserPermissionAssign(
            user_uuid=actor.uuid, permission_uuid=publish.uuid, scope="all", team_uuid=team.uuid
        )
    )
    await db.flush()

    capabilities = set(await authz.capabilities(actor, db))

    assert capabilities & GOV_TEAM_ROLE_ONLY_PERMS == {Perm.ANN_PUBLISH}
    await authz.require_scope(actor, Perm.ANN_PUBLISH, db)


async def test_public_capabilities_are_listed_with_no_grant_and_with_a_none_grant(db):
    """As in require_scope: a public capability is Scope.ALL whatever the matrix says."""
    bare = Role(name="空角色", kind="platform")
    db.add(bare)
    await db.flush()
    ticket_view = await _permission(db, Perm.TICKET_VIEW)
    db.add(RolePermissionAssign(role_uuid=bare.uuid, permission_uuid=ticket_view.uuid, scope="none"))
    actor = await _acting(db, bare)

    assert await authz.capabilities(actor, db) == [perm for perm in Perm if perm in PUBLIC_PERMS]


async def test_the_seeded_user_lists_public_capabilities_it_holds_no_grant_for(db):
    """The seed gives `user` no announcement.view or pre_departure.view; both are public anyway."""
    actor = await _acting(db, await _seed_role(db, "user"))

    capabilities = await authz.capabilities(actor, db)

    assert Perm.ANN_VIEW not in GRANTS["user"] and Perm.ANN_VIEW in capabilities
    assert Perm.PREDEP_VIEW not in GRANTS["user"] and Perm.PREDEP_VIEW in capabilities
    assert Perm.ROLE_REQUEST_ADD in capabilities
    assert Perm.ANN_VIEW_ADMIN not in capabilities


async def test_a_direct_grant_on_the_active_identity_is_listed(db):
    """Include direct grants added at runtime to the active identity."""
    actor = await _acting(db, await _seed_role(db, "user"))
    team_view = await _permission(db, Perm.TEAM_VIEW)
    db.add(UserPermissionAssign(user_uuid=actor.uuid, permission_uuid=team_view.uuid, scope="all"))
    await db.flush()

    assert Perm.TEAM_VIEW in await authz.capabilities(actor, db)


@pytest.mark.parametrize("with_team", [False, True], ids=["platform", "team"])
async def test_listing_costs_a_fixed_number_of_queries(db, with_team):
    """Grants are read once and the gov-team answer once, however many capabilities there are."""
    team = None
    if with_team:
        team = Team(name="隊", type="gov")
        db.add(team)
        await db.flush()
    actor = await _acting(db, await _seed_role(db, "admin" if with_team else "super_admin"), team)
    count = Mock()

    engine = db.bind.sync_engine
    event.listen(engine, "before_cursor_execute", count)
    try:
        await authz.capabilities(actor, db)
    finally:
        event.remove(engine, "before_cursor_execute", count)

    assert count.call_count == (3 if with_team else 2)


async def test_users_me_lists_the_identity_the_request_acts_as(client, db_session, redis):
    """Back office: the token's identity. Site (X-WG-Realm: site): the caller's `user` grant (ADR-289)."""
    user_role = await _seed_role(db_session, "user")
    auditor_role = await _seed_role(db_session, "data_auditor")
    account = User(name="資料檢核員")
    db_session.add(account)
    await db_session.flush()
    db_session.add_all(
        [
            UserRoleAssign(user_uuid=account.uuid, role_uuid=user_role.uuid),
            UserRoleAssign(user_uuid=account.uuid, role_uuid=auditor_role.uuid),
        ]
    )
    account_uuid, auditor_uuid = str(account.uuid), str(auditor_role.uuid)
    await db_session.commit()
    headers = await auth_headers_for(redis, account_uuid, auditor_uuid)

    back_office = await client.get("/api/v1/users/me", headers=headers)
    site = await client.get("/api/v1/users/me", headers={**headers, **SITE})
    patched = await client.patch("/api/v1/users/me", json={"name": "改名"}, headers=headers)

    assert back_office.status_code == 200, back_office.text
    assert back_office.json()["active_identity"]["role"] == "data_auditor"
    assert "audit.view" in back_office.json()["capabilities"]
    assert "ticket.add" not in back_office.json()["capabilities"]
    assert site.status_code == 200, site.text
    assert site.json()["active_identity"]["role"] == "user"
    assert "ticket.add" in site.json()["capabilities"]
    assert "audit.view" not in site.json()["capabilities"]
    assert patched.status_code == 200, patched.text
    assert patched.json()["capabilities"] == back_office.json()["capabilities"]
