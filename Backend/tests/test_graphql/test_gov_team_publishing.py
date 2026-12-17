"""BE-043: gov teams publish and close announcements and publish the briefing; NGO teams do not (ADR-467/468).

Each team identity holds the seed's publishing grants through a team role of its own, so the shared
GraphQL database's `admin` and `member` roles stay as other tests expect them. The fence keys on the
identity being a team role and on the team's type, not on the role's name, so this is the same check.
The GraphQL test DB is not reset between tests: every assertion is about the rows a test creates.
"""

import uuid

import pytest
from sqlalchemy import select

from app.core.identity import encode_act
from app.core.permissions import Perm
from app.core.security import create_access_token
from app.models.auth import User
from app.models.rbac import Permission, Role, RolePermissionAssign, UserPermissionAssign, UserRoleAssign
from app.models.team import Team
from app.repositories.session_repository import SessionRepository
from scripts.seed_rbac import ROLES_DATA
from tests.test_graphql.conftest import _create_user_with_grants, auth_header
from tests.test_graphql.conftest import test_db as graphql_db  # renamed so pytest does not collect it

pytestmark = pytest.mark.asyncio

_MEMBER_GRANTS = next(spec["permissions"] for spec in ROLES_DATA if spec["name"] == "member")
_PUBLISHING = (Perm.ANN_VIEW_ADMIN, Perm.ANN_PUBLISH, Perm.ANN_EDIT, Perm.PREDEP_PUBLISH, Perm.PREDEP_EDIT)

CREATE = "mutation($c: String!) { createAnnouncement(input: {content: $c}) { uuid active } }"
SET_ACTIVE = (
    "mutation($u: UUID!, $a: Boolean!) { setAnnouncementActive(uuid: $u, active: $a) { uuid active } }"
)
DELETE = "mutation($u: UUID!) { deleteAnnouncement(uuid: $u) }"
GENERATE = "mutation($c: String!) { generateBriefing(input: {content: $c}) { uuid status } }"
PUBLISH_BRIEFING = "mutation($u: UUID!) { publishBriefing(uuid: $u) { uuid status } }"
DELETE_BRIEFING = "mutation($u: UUID!) { deleteBriefing(uuid: $u) }"


async def _permission(db, perm: Perm) -> Permission:
    """The permission row for `perm`, added if no one has yet."""
    found = (await db.execute(select(Permission).where(Permission.key == perm.value))).scalar_one_or_none()
    if found is not None:
        return found
    permission = Permission(key=perm.value)
    db.add(permission)
    await db.flush()
    return permission


async def _team_token(redis, team_type: str, *, role_grants=True, direct: tuple[Perm, ...] = ()) -> str:
    """A token acting as a team identity of a new `team_type` team.

    With `role_grants` the team role holds the publishing grants as the seed gives `member`; `direct`
    are per-user grants bound to the team, as a super admin gives them at /admin/rbac (ADR-073).
    """
    async with graphql_db() as db:
        team = Team(name=f"發布-{uuid.uuid4().hex[:8]}", type=team_type)
        role = Role(name=f"team-adhoc-{uuid.uuid4().hex[:8]}", kind="team")
        user = User(name=f"pub_{uuid.uuid4().hex[:8]}")
        db.add_all([team, role, user])
        await db.flush()
        if role_grants:
            for perm in _PUBLISHING:
                permission = await _permission(db, perm)
                db.add(
                    RolePermissionAssign(
                        role_uuid=role.uuid, permission_uuid=permission.uuid, scope=_MEMBER_GRANTS[perm]
                    )
                )
        for perm in direct:
            permission = await _permission(db, perm)
            db.add(
                UserPermissionAssign(
                    user_uuid=user.uuid, permission_uuid=permission.uuid, scope="all", team_uuid=team.uuid
                )
            )
        db.add(UserRoleAssign(user_uuid=user.uuid, role_uuid=role.uuid, team_uuid=team.uuid))
        user_uuid, act = str(user.uuid), encode_act(str(role.uuid), str(team.uuid))
    sid, _ = await SessionRepository(redis).create_session(user_uuid, "test", act=act)
    return create_access_token(data={"sub": user_uuid}, sid=sid, act=act)


async def _post(client, token, query, variables):
    resp = await client.post(
        "/graphql", json={"query": query, "variables": variables}, headers=auth_header(token)
    )
    return resp.json()


def _ok(body, field):
    assert "errors" not in body, body
    return body["data"][field]


def _refused(body):
    assert body.get("data") is None or not any(body["data"].values()), body
    assert "Permission Denied" in body["errors"][0]["message"], body


async def _super_admins_live_announcement(client, redis) -> str:
    """An announcement someone else (a platform publisher) wrote and put live; its uuid."""
    _, token = await _create_user_with_grants(
        redis, ((Perm.ANN_EDIT, "all"), (Perm.ANN_PUBLISH, "all"), (Perm.ANN_VIEW_ADMIN, "all"))
    )
    created = _ok(await _post(client, token, CREATE, {"c": "超管發的公告"}), "createAnnouncement")
    _ok(await _post(client, token, SET_ACTIVE, {"u": created["uuid"], "a": True}), "setAnnouncementActive")
    return created["uuid"]


async def test_a_gov_team_publishes_and_closes_any_announcement_but_cannot_delete(client, redis):
    """Carol 2026-12-17: gov closes or replaces any announcement, a super admin's too, and deletes none."""
    others = await _super_admins_live_announcement(client, redis)
    token = await _team_token(redis, "gov")

    created = _ok(await _post(client, token, CREATE, {"c": "指揮中心改至大進國小"}), "createAnnouncement")
    published = _ok(
        await _post(client, token, SET_ACTIVE, {"u": created["uuid"], "a": True}), "setAnnouncementActive"
    )
    closed = _ok(await _post(client, token, SET_ACTIVE, {"u": others, "a": False}), "setAnnouncementActive")

    assert published["active"] is True
    assert closed["active"] is False
    _refused(await _post(client, token, DELETE, {"u": others}))
    _refused(await _post(client, token, DELETE, {"u": created["uuid"]}))


async def test_an_ngo_team_neither_writes_nor_closes_announcements(client, redis):
    """The same role grants on an NGO team resolve to `none` (GOV_TEAM_ROLE_ONLY_PERMS)."""
    others = await _super_admins_live_announcement(client, redis)
    token = await _team_token(redis, "ngo")

    _refused(await _post(client, token, CREATE, {"c": "NGO 想發的公告"}))
    _refused(await _post(client, token, SET_ACTIVE, {"u": others, "a": False}))


async def test_a_direct_grant_lets_an_ngo_team_publish(client, redis):
    """A super admin's direct grant to the NGO identity counts (ADR-073): that is what it is for."""
    token = await _team_token(redis, "ngo", role_grants=False, direct=(Perm.ANN_EDIT, Perm.ANN_PUBLISH))

    created = _ok(await _post(client, token, CREATE, {"c": "個別授權的 NGO 公告"}), "createAnnouncement")
    published = _ok(
        await _post(client, token, SET_ACTIVE, {"u": created["uuid"], "a": True}), "setAnnouncementActive"
    )

    assert published["active"] is True


async def test_a_gov_team_drafts_and_publishes_the_briefing_but_cannot_delete_a_draft(client, redis):
    """Briefing: as the announcements (BE-043); deleting a draft stays super_admin's."""
    token = await _team_token(redis, "gov")

    draft = _ok(await _post(client, token, GENERATE, {"c": "## 交通資訊\n省道封閉"}), "generateBriefing")
    second = _ok(await _post(client, token, GENERATE, {"c": "草稿"}), "generateBriefing")
    published = _ok(await _post(client, token, PUBLISH_BRIEFING, {"u": draft["uuid"]}), "publishBriefing")

    assert published["status"] == "PUBLISHED"
    _refused(await _post(client, token, DELETE_BRIEFING, {"u": second["uuid"]}))


async def test_an_ngo_team_does_not_draft_the_briefing(client, redis):
    """An NGO identity's role grant of pre_departure.edit resolves to `none`."""
    token = await _team_token(redis, "ngo")

    _refused(await _post(client, token, GENERATE, {"c": "NGO 的草稿"}))


UPDATE = (
    "mutation($u: UUID!, $c: String!) { updateAnnouncement(uuid: $u, input: {content: $c}) { uuid content } }"
)
GET = "query($u: UUID!) { announcement(uuid: $u) { content active } }"


async def test_a_gov_team_replaces_a_live_announcement_rather_than_rewriting_it(client, redis):
    """ADR-471: a team does not edit a live announcement in place; it closes it or publishes a new one."""
    others = await _super_admins_live_announcement(client, redis)
    token = await _team_token(redis, "gov")

    body = await _post(client, token, UPDATE, {"u": others, "c": "政府隊改掉超管的字"})

    assert body.get("data") is None, body
    assert "publish a new announcement" in body["errors"][0]["message"], body
    _, reader = await _create_user_with_grants(redis, ((Perm.ANN_EDIT, "all"),))
    kept = _ok(await _post(client, reader, GET, {"u": others}), "announcement")
    assert kept == {"content": "超管發的公告", "active": True}


async def test_a_gov_team_still_edits_its_own_draft(client, redis):
    """Only live announcements are refused: a draft is not public, so editing it changes no page."""
    token = await _team_token(redis, "gov")
    draft = _ok(await _post(client, token, CREATE, {"c": "草稿"}), "createAnnouncement")

    edited = _ok(
        await _post(client, token, UPDATE, {"u": draft["uuid"], "c": "草稿改過"}), "updateAnnouncement"
    )

    assert edited["content"] == "草稿改過"


async def test_a_platform_publisher_still_edits_a_live_announcement_in_place(client, redis):
    """ADR-335 stands for a platform identity such as super_admin."""
    others = await _super_admins_live_announcement(client, redis)
    _, token = await _create_user_with_grants(redis, ((Perm.ANN_EDIT, "all"), (Perm.ANN_PUBLISH, "all")))

    edited = _ok(await _post(client, token, UPDATE, {"u": others, "c": "超管改字"}), "updateAnnouncement")

    assert edited["content"] == "超管改字"


async def test_closing_a_published_announcement_does_not_open_it_to_a_teams_rewrite(client, redis):
    """ADR-471: a team edits only drafts. Closed or replaced, a published announcement keeps its words."""
    others = await _super_admins_live_announcement(client, redis)
    token = await _team_token(redis, "gov")
    _ok(await _post(client, token, SET_ACTIVE, {"u": others, "a": False}), "setAnnouncementActive")

    body = await _post(client, token, UPDATE, {"u": others, "c": "關掉後改字"})

    assert body.get("data") is None, body
    _, reader = await _create_user_with_grants(redis, ((Perm.ANN_EDIT, "all"),))
    kept = _ok(await _post(client, reader, GET, {"u": others}), "announcement")
    assert kept == {"content": "超管發的公告", "active": False}


async def test_a_gov_team_cannot_rewrite_its_own_announcement_once_published(client, redis):
    """The rule is about the page's history, not about whose it is: publish a new one instead."""
    token = await _team_token(redis, "gov")
    mine = _ok(await _post(client, token, CREATE, {"c": "第一版"}), "createAnnouncement")
    _ok(await _post(client, token, SET_ACTIVE, {"u": mine["uuid"], "a": True}), "setAnnouncementActive")
    _ok(await _post(client, token, SET_ACTIVE, {"u": mine["uuid"], "a": False}), "setAnnouncementActive")

    body = await _post(client, token, UPDATE, {"u": mine["uuid"], "c": "第二版"})

    assert body.get("data") is None, body


CREATE_TEMPLATE = """
mutation($c: String!) { createBriefingTemplate(input: {content: $c, tags: [], state: BRIEFING}) { uuid } }
"""
UPDATE_TEMPLATE = (
    "mutation($u: UUID!, $c: String) { updateBriefingTemplate(uuid: $u, input: {content: $c}) { uuid } }"
)
LIST_TEMPLATES = "{ briefingTemplates { uuid } }"
GENERATE_FROM = "mutation($t: UUID!) { generateBriefing(input: {templateUuid: $t}) { uuid content } }"


async def _super_admins_template(client, redis) -> str:
    """A template a platform publisher wrote; its uuid."""
    _, token = await _create_user_with_grants(
        redis, ((Perm.PREDEP_EDIT, "all"), (Perm.PREDEP_PUBLISH, "all"))
    )
    return _ok(await _post(client, token, CREATE_TEMPLATE, {"c": "水災範本"}), "createBriefingTemplate")[
        "uuid"
    ]


async def test_templates_are_written_by_a_platform_identity_only(client, redis):
    """ADR-472: a gov team neither creates nor edits a template; it reads them and drafts from one."""
    template = await _super_admins_template(client, redis)
    token = await _team_token(redis, "gov")

    created = await _post(client, token, CREATE_TEMPLATE, {"c": "政府隊的範本"})
    edited = await _post(client, token, UPDATE_TEMPLATE, {"u": template, "c": ""})
    listed = _ok(await _post(client, token, LIST_TEMPLATES, {}), "briefingTemplates")
    drafted = _ok(await _post(client, token, GENERATE_FROM, {"t": template}), "generateBriefing")

    assert created.get("data") is None and "template" in created["errors"][0]["message"], created
    assert edited.get("data") is None and "template" in edited["errors"][0]["message"], edited
    assert template in {t["uuid"] for t in listed}
    assert drafted["content"] == "水災範本"
