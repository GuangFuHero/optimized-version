"""Tests for the single-row project settings table and the dynamic-field config columns.

Feature 013 (Spec/013-project-settings-activity/decisions.md ADR-090/091/095).
"""

import logging

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings
from app.core.permissions import Perm
from app.db.triggers import AUDITED_TABLES
from app.models.auth import User
from app.models.project_settings import ProjectSettings
from app.models.property_config import (
    StationPropertyConfig,
    TaskPropertyConfig,
    TicketPropertyConfig,
)
from app.models.rbac import Permission, Role, RolePermissionAssign, UserRoleAssign
from app.models.team import Team
from app.repositories.config_repository import (
    PropertyConfigValidationError,
    station_property_config_repository,
    task_property_config_repository,
)
from app.repositories.project_settings_repository import project_settings_repository
from scripts.seed_rbac import ROLES_DATA
from tests.conftest import auth_headers_for

pytestmark = pytest.mark.asyncio


async def test_second_row_is_rejected(db):
    """The table holds exactly one row — the deployment's single disaster (ADR-090)."""
    db.add(ProjectSettings(name="花蓮 0816", disaster_types=["landslide", "flood"]))
    await db.commit()

    db.add(ProjectSettings(name="第二場災害", disaster_types=["fire"]))
    with pytest.raises(IntegrityError):
        await db.commit()


@pytest.mark.parametrize(
    "view",
    [
        {"map_center_lat": 121.418, "map_center_lng": 23.67, "map_zoom": 14},
        {"map_center_lat": 23.67, "map_center_lng": 121.418, "map_zoom": 19},
        {"map_bounds_west": 118.13, "map_bounds_south": 21.85},
        {
            "map_bounds_west": 122.1,
            "map_bounds_south": 21.85,
            "map_bounds_east": 118.13,
            "map_bounds_north": 26.4,
        },
        {
            "map_bounds_west": 118.13,
            "map_bounds_south": 26.4,
            "map_bounds_east": 122.1,
            "map_bounds_north": 21.85,
        },
        {
            "map_bounds_west": 118.13,
            "map_bounds_south": 21.85,
            "map_bounds_east": 222.1,
            "map_bounds_north": 26.4,
        },
        {"map_bounds_west": 0, "map_bounds_south": 0, "map_bounds_east": 0, "map_bounds_north": 0},
        {
            "map_bounds_west": 118.13,
            "map_bounds_south": 21.85,
            "map_bounds_east": 122.1,
            "map_bounds_north": 95,
        },
    ],
    ids=[
        "swapped-centre",
        "zoom-19",
        "half-set-bounds",
        "west-past-east",
        "south-past-north",
        "longitude-222",
        "empty-box",
        "latitude-95",
    ],
)
async def test_a_view_the_map_cannot_open_is_refused_by_the_table(db, view):
    """The table holds the API's ranges too, so a row written past the API cannot hold a bad view or box.

    The `MAP_BOUNDS` setting refuses the same boxes.
    """
    db.add(ProjectSettings(name="花蓮 0816", **view))
    with pytest.raises(IntegrityError):
        await db.commit()
    box = tuple(view.get(f"map_bounds_{edge}") for edge in ("west", "south", "east", "north"))
    if None not in box:
        with pytest.raises(ValueError, match="MAP_BOUNDS"):
            Settings(MAP_BOUNDS=box)


async def test_disaster_types_round_trips_as_a_list(db):
    """Mixed disasters are a set of types on one event, not separate events."""
    db.add(ProjectSettings(name="花蓮 0816", disaster_types=["landslide", "flood"]))
    await db.commit()
    value = await db.scalar(text("SELECT disaster_types FROM project_settings"))
    assert value == ["landslide", "flood"]


async def test_disaster_types_defaults_to_empty(db):
    """An unconfigured deployment enables every field (empty = no filter)."""
    db.add(ProjectSettings(name="未設定"))
    await db.commit()
    assert await db.scalar(text("SELECT disaster_types FROM project_settings")) == []


async def test_station_config_unique_key_is_enforced_by_the_database(db):
    """Upsert has always keyed on (type, property_name); the DB never guaranteed it (ADR-091)."""
    db.add(StationPropertyConfig(station_type="shelter", property_name="發電機", data_type="number"))
    await db.commit()
    db.add(StationPropertyConfig(station_type="shelter", property_name="發電機", data_type="text"))
    with pytest.raises(IntegrityError):
        await db.commit()


async def test_task_config_unique_key_is_enforced_by_the_database(db):
    """The same (type, property_name) uniqueness holds for task configs."""
    db.add(TaskPropertyConfig(task_type="rescue", property_name="樓層", data_type="number"))
    await db.commit()
    db.add(TaskPropertyConfig(task_type="rescue", property_name="樓層", data_type="text"))
    with pytest.raises(IntegrityError):
        await db.commit()


async def test_config_defaults(db):
    """New rows are enabled, unordered and enabled for every disaster type (ADR-095)."""
    cfg = StationPropertyConfig(station_type="shelter", property_name="發電機", data_type="number")
    db.add(cfg)
    await db.commit()
    await db.refresh(cfg)
    assert cfg.disaster_types == []  # 空陣列 = 不分災害型別一律啟用
    assert cfg.is_active is True
    assert cfg.sort_order == 0
    assert cfg.label is None  # 前端回退顯示 property_name


# ──────────────────────────────────────────────
# Admin endpoints: GET / PATCH /admin/project-settings (ADR-090)
# ──────────────────────────────────────────────

SETTINGS_URL = "/api/v1/admin/project-settings"


async def _auth_header(redis, user_uuid: str, role_uuid=None, team_uuid=None) -> dict:
    """Bearer headers backed by a live session, the way production mints them.

    A bare `create_access_token` carries no session (014) and no identity (010): it 401s
    before the assertion runs, and would resolve to zero grants if it got past that.
    """
    return await auth_headers_for(redis, user_uuid, role_uuid, team_uuid)


async def _make_project_admin(db):
    """Create a user holding project.view + project.edit; return (uuid, role_uuid) as strs.

    The role's uuid is needed because the token has to name the identity it acts as, and it
    is captured before the commit: later commits expire the instance (expire_on_commit=True)
    and reading `.uuid` afterwards is a lazy reload AsyncSession cannot service.
    """
    role = Role(name="super_admin", kind="platform")
    db.add(role)
    await db.flush()
    for perm in (Perm.PROJECT_VIEW, Perm.PROJECT_EDIT):
        permission = Permission(key=perm.value)
        db.add(permission)
        await db.flush()
        db.add(RolePermissionAssign(role_uuid=role.uuid, permission_uuid=permission.uuid, scope="all"))
    user = User(name="Super Admin")
    db.add(user)
    await db.flush()
    user_uuid, role_uuid = str(user.uuid), str(role.uuid)
    db.add(UserRoleAssign(user_uuid=user.uuid, role_uuid=role.uuid))
    await db.commit()
    return user_uuid, role_uuid


async def _make_plain_user(db) -> str:
    """Create a user with no role grants; return their uuid as a str."""
    user = User(name="Plain User")
    db.add(user)
    await db.flush()
    user_uuid = str(user.uuid)
    await db.commit()
    return user_uuid


async def _make_seeded_identity(db, role_name: str) -> tuple[str, str, str | None]:
    """Create a user holding `role_name` as seed_rbac grants it; return (user, role, team) uuids.

    The grants come from ROLES_DATA instead of being restated here, so these tests follow the
    seed. The role is reused when present, since `db_session` already creates `user` with no
    grants. A team-kind role is held through a team, which ADR-073's CHECK requires.
    """
    spec = next(r for r in ROLES_DATA if r["name"] == role_name)
    role = await db.scalar(select(Role).where(Role.name == spec["name"]))
    if role is None:
        role = Role(name=spec["name"], kind=spec["kind"])
        db.add(role)
        await db.flush()
    for perm, scope in spec["permissions"].items():
        permission = await db.scalar(select(Permission).where(Permission.key == perm.value))
        if permission is None:
            permission = Permission(key=perm.value)
            db.add(permission)
            await db.flush()
        db.add(RolePermissionAssign(role_uuid=role.uuid, permission_uuid=permission.uuid, scope=scope))
    team = None
    if spec["kind"] == "team":
        team = Team(name=f"team-for-{role_name}", type="gov")
        db.add(team)
        await db.flush()
    user = User(name=f"Seeded {role_name}")
    db.add(user)
    await db.flush()
    db.add(
        UserRoleAssign(
            user_uuid=user.uuid,
            role_uuid=role.uuid,
            team_uuid=team.uuid if team is not None else None,
        )
    )
    uuids = (str(user.uuid), str(role.uuid), str(team.uuid) if team is not None else None)
    await db.commit()
    return uuids


async def test_get_project_settings_is_empty_before_first_write(client, db_session, redis):
    """An unconfigured deployment answers with the empty shape, not a 404."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)

    resp = await client.get(SETTINGS_URL, headers=await _auth_header(redis, admin_uuid, role_uuid))

    assert resp.status_code == 200, resp.text
    assert resp.json()["disaster_types"] == []
    assert resp.json()["uuid"] is None


async def test_patch_creates_the_row_when_the_table_is_empty(client, db_session, redis):
    """PATCH is an upsert: the first call creates the deployment's one row."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={
            "name": "花蓮 0816",
            "disaster_types": ["landslide", "flood"],
        },
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == "花蓮 0816"
    # Sorted, not insertion order (ADR-246): the analytics duplicate join compares two
    # tickets' disaster_types with `==`, and PostgreSQL array equality is order-sensitive.
    assert resp.json()["disaster_types"] == ["flood", "landslide"]
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 1


async def test_repeated_patch_never_creates_a_second_row(client, db_session, redis):
    """The single-row invariant survives repeated writes (ADR-090)."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["landslide"]},
    )

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"disaster_types": ["fire"]},
    )

    assert resp.status_code == 200, resp.text
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 1
    # PATCH semantics: the omitted name kept its stored value.
    assert resp.json()["name"] == "花蓮 0816"
    assert resp.json()["disaster_types"] == ["fire"]


async def test_the_short_name_is_set_trimmed_and_cleared(client, db_session, redis):
    """ADR-392: optional, so a blank or null one clears it and the full name is shown instead."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)
    await client.patch(SETTINGS_URL, headers=headers, json={"name": "花蓮馬太鞍溪堰塞湖專案"})

    set_ = await client.patch(SETTINGS_URL, headers=headers, json={"short_name": "  花蓮馬太鞍溪 "})
    read = await client.get(SETTINGS_URL, headers=headers)
    blanked = await client.patch(SETTINGS_URL, headers=headers, json={"short_name": "  "})
    await client.patch(SETTINGS_URL, headers=headers, json={"short_name": "花蓮馬太鞍溪"})
    untouched = await client.patch(SETTINGS_URL, headers=headers, json={"disaster_types": ["flood"]})
    nulled = await client.patch(SETTINGS_URL, headers=headers, json={"short_name": None})

    assert set_.status_code == 200, set_.text
    assert (set_.json()["short_name"], read.json()["short_name"]) == ("花蓮馬太鞍溪", "花蓮馬太鞍溪")
    assert blanked.json()["short_name"] is None
    assert untouched.json()["short_name"] == "花蓮馬太鞍溪"
    assert nulled.json()["short_name"] is None


async def test_a_short_name_past_30_characters_is_refused(client, db_session, redis):
    """It has to fit a phone's top bar; the full name is the place for the rest."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)

    resp = await client.patch(SETTINGS_URL, headers=headers, json={"name": "花蓮", "short_name": "長" * 31})

    assert resp.status_code == 422, resp.text
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 0


async def test_spaces_around_a_30_character_short_name_do_not_count(client, db_session, redis):
    """It is trimmed before the length check, so padding neither pushes it over nor gets stored."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)

    resp = await client.patch(
        SETTINGS_URL, headers=headers, json={"name": "花蓮", "short_name": "  " + "長" * 30 + " "}
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["short_name"] == "長" * 30


GUANGFU = {"lat": 23.67, "lng": 121.418, "zoom": 14}
GUANGFU_BOUNDS = {"west": 121.2, "south": 23.5, "east": 121.6, "north": 23.8}


async def test_the_map_view_is_set_kept_and_cleared(client, db_session, redis):
    """ADR-395: sent whole, kept while a PATCH leaves it out, cleared by null.

    The bounds work the same way, and clearing them keeps the view.
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)
    unconfigured = await client.get(SETTINGS_URL, headers=headers)
    await client.patch(SETTINGS_URL, headers=headers, json={"name": "花蓮馬太鞍溪堰塞湖專案"})
    unset = await client.get(SETTINGS_URL, headers=headers)

    set_ = await client.patch(
        SETTINGS_URL, headers=headers, json={"map_view": GUANGFU, "map_bounds": GUANGFU_BOUNDS}
    )
    read = await client.get(SETTINGS_URL, headers=headers)
    untouched = await client.patch(SETTINGS_URL, headers=headers, json={"disaster_types": ["flood"]})
    bounds_cleared = await client.patch(SETTINGS_URL, headers=headers, json={"map_bounds": None})
    cleared = await client.patch(SETTINGS_URL, headers=headers, json={"map_view": None})

    assert (unconfigured.json()["map_view"], unset.json()["map_view"]) == (None, None)
    assert (unconfigured.json()["map_bounds"], unset.json()["map_bounds"]) == (None, None)
    assert set_.status_code == 200, set_.text
    assert (set_.json()["map_view"], read.json()["map_view"]) == (GUANGFU, GUANGFU)
    assert (set_.json()["map_bounds"], read.json()["map_bounds"]) == (GUANGFU_BOUNDS, GUANGFU_BOUNDS)
    assert untouched.json()["map_view"] == GUANGFU
    assert untouched.json()["map_bounds"] == GUANGFU_BOUNDS
    assert bounds_cleared.json()["map_view"] == GUANGFU
    assert bounds_cleared.json()["map_bounds"] is None
    assert cleared.json()["map_view"] is None
    assert cleared.json()["map_bounds"] is None
    assert await db_session.scalar(text("SELECT map_zoom FROM project_settings")) is None
    assert await db_session.scalar(text("SELECT map_bounds_west FROM project_settings")) is None


@pytest.mark.parametrize(
    "part",
    [
        {"map_view": {**GUANGFU, "lat": 90.5}},
        {"map_view": {**GUANGFU, "lng": -180.5}},
        {"map_view": {**GUANGFU, "zoom": 5}},
        {"map_view": {**GUANGFU, "zoom": 18}},
        {"map_view": {**GUANGFU, "zoom": 14.5}},
        {"map_view": {"lat": 23.67, "lng": 121.418}},
        {"map_bounds": {**GUANGFU_BOUNDS, "west": -180.5}},
        {"map_bounds": {**GUANGFU_BOUNDS, "north": 90.5}},
        {"map_bounds": {k: v for k, v in GUANGFU_BOUNDS.items() if k != "north"}},
        {"map_bounds": {**GUANGFU_BOUNDS, "west": GUANGFU_BOUNDS["east"]}},
        {"map_bounds": {**GUANGFU_BOUNDS, "south": 24.0}},
    ],
    ids=[
        "latitude off the globe",
        "longitude off the globe",
        "zoomed out past the map",
        "zoomed in past the map",
        "a fractional zoom",
        "no zoom",
        "bounds west off the globe",
        "bounds north off the globe",
        "bounds with no north",
        "bounds west not west of east",
        "bounds south not south of north",
    ],
)
async def test_a_map_view_the_site_cannot_open_is_refused(client, db_session, redis, part):
    """The map allows zoom 6 to 17; the centre is on the globe; all three are needed.

    The bounds are on the globe, all four, with west < east and south < north.
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)

    resp = await client.patch(SETTINGS_URL, headers=headers, json={"name": "花蓮", **part})

    assert resp.status_code == 422, resp.text
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 0


async def test_reads_are_refused_without_project_view(client, db_session, redis):
    """Reading the settings requires project.view — not every logged-in user has it."""
    user_uuid = await _make_plain_user(db_session)

    resp = await client.get(SETTINGS_URL, headers=await _auth_header(redis, user_uuid))

    assert resp.status_code == 403, resp.text


async def test_writes_are_refused_without_project_edit(client, db_session, redis):
    """Changing the disaster types requires project.edit (ADR-090)."""
    user_uuid = await _make_plain_user(db_session)

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, user_uuid),
        json={"name": "亂改", "disaster_types": ["fire"]},
    )

    assert resp.status_code == 403, resp.text
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 0


BACK_OFFICE_ROLES = ("data_auditor", "super_admin", "admin", "member")


@pytest.mark.parametrize("role_name", BACK_OFFICE_ROLES)
async def test_every_back_office_identity_reads_the_settings(client, db_session, redis, role_name):
    """ADR-324: every back-office page's shell shows the disaster, so every staff identity reads it."""
    user_uuid, role_uuid, team_uuid = await _make_seeded_identity(db_session, role_name)

    resp = await client.get(SETTINGS_URL, headers=await _auth_header(redis, user_uuid, role_uuid, team_uuid))

    assert resp.status_code == 200, resp.text


@pytest.mark.parametrize("role_name", ("data_auditor", "admin", "member"))
async def test_reading_the_settings_does_not_let_a_back_office_identity_change_them(
    client, db_session, redis, role_name
):
    """project.edit stays with the super admin (ADR-090, ADR-324)."""
    user_uuid, role_uuid, team_uuid = await _make_seeded_identity(db_session, role_name)
    headers = await _auth_header(redis, user_uuid, role_uuid, team_uuid)

    resp = await client.patch(
        SETTINGS_URL, headers=headers, json={"name": "亂改", "disaster_types": ["fire"]}
    )

    assert resp.status_code == 403, resp.text
    assert await db_session.scalar(text("SELECT count(*) FROM project_settings")) == 0


async def test_a_citizen_identity_still_cannot_read_the_settings(client, db_session, redis):
    """The site never reads them, and the disaster types its report form needs are public (ADR-263)."""
    user_uuid, role_uuid, _ = await _make_seeded_identity(db_session, "user")

    resp = await client.get(SETTINGS_URL, headers=await _auth_header(redis, user_uuid, role_uuid))

    assert resp.status_code == 403, resp.text


async def test_project_settings_changes_are_audited(client, db_session, redis):
    """project_settings is in AUDITED_TABLES, so edits land in audit_logs (ADR-090)."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)

    await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["landslide"]},
    )
    await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"disaster_types": ["fire"]},
    )

    actions = list(
        await db_session.scalars(
            text("SELECT action FROM audit_logs WHERE table_name = 'project_settings' ORDER BY created_at")
        )
    )
    assert actions == ["INSERT", "UPDATE"]


async def test_project_settings_is_registered_as_audited():
    """Guards the wiring: forgetting the AUDITED_TABLES entry silently loses the trail."""
    assert "project_settings" in AUDITED_TABLES


# ──────────────────────────────────────────────
# Disaster-type label normalization (ADR-091 補充)
# ──────────────────────────────────────────────


async def test_settings_disaster_types_are_lowercased_on_write(client, db_session, redis):
    """Labels are matched by exact string equality, so casing must not be a mismatch source."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={
            "name": "花蓮 0816",
            "disaster_types": ["Flood", " LANDSLIDE ", "flood"],
        },
    )

    assert resp.status_code == 200, resp.text
    # lower-cased, trimmed, de-duplicated, original order kept
    assert resp.json()["disaster_types"] == ["flood", "landslide"]


async def test_config_disaster_types_are_lowercased_on_write(db):
    """The config side is normalized the same way, or the two sides could never match."""
    cfg = await station_property_config_repository.upsert(
        db,
        station_type="shelter",
        property_name="淹水深度",
        data_type="number",
        enum_options=None,
        disaster_types=["Flood", "flood ", "LANDSLIDE"],
    )

    assert cfg.disaster_types == ["flood", "landslide"]


async def test_mixed_case_settings_still_match_config(client, db_session, redis):
    """The whole point: a mis-cased setting must not silently blank out the field list."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    await station_property_config_repository.upsert(
        db_session,
        station_type="shelter",
        property_name="淹水深度",
        data_type="number",
        enum_options=None,
        disaster_types=["flood"],
    )

    await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["Flood"]},
    )

    types = await project_settings_repository.get_current_disaster_types(db_session)
    rows = await station_property_config_repository.list_by_type(db_session, "shelter", disaster_types=types)
    # The migrations seed shelter fields too: the mis-cased setting must list what the right case does.
    cased = await station_property_config_repository.list_by_type(
        db_session, "shelter", disaster_types=["flood"]
    )
    assert "淹水深度" in [r.property_name for r in rows]
    assert [r.property_name for r in rows] == [r.property_name for r in cased]


async def test_empty_disaster_types_survives_normalization(db):
    """An empty list means "every disaster type" — it must not be confused with "not supplied"."""
    cfg = await station_property_config_repository.upsert(
        db,
        station_type="shelter",
        property_name="收容人數",
        data_type="number",
        enum_options=None,
        disaster_types=[],
    )

    assert cfg.disaster_types == []


# ──────────────────────────────────────────────
# PR #36 review findings (ADR-168/100/101)
# ──────────────────────────────────────────────


async def test_a_typo_in_a_disaster_type_is_now_rejected(client, db_session, redis):
    """`"floods"` for `"flood"` is refused outright since feature 018 closed the vocabulary.

    ADR-169 could only warn, because ADR-091 left the vocabulary open with nothing to check a
    label against; now the label has to be a key in `disaster_types`, so rejecting beats warning.
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["floods"]},
    )

    assert resp.status_code == 422, resp.text
    assert "floods" in resp.text


async def test_a_disaster_type_no_field_uses_comes_back_as_a_warning(client, db_session, caplog, redis):
    """A real type that no field is configured for is a warning, not an error (ADR-169).

    This is what survives of ADR-169 now that the typo half is a hard rejection: `earthquake` is
    a valid key, but with every field scoped to `flood` it empties the forms just as thoroughly.
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    db_session.add(
        StationPropertyConfig(
            station_type="shelter",
            property_name="淹水深度",
            data_type="number",
            disaster_types=["flood"],
        )
    )
    await db_session.commit()

    with caplog.at_level(logging.WARNING):
        resp = await client.patch(
            SETTINGS_URL,
            headers=await _auth_header(redis, admin_uuid, role_uuid),
            json={"name": "花蓮 0816", "disaster_types": ["earthquake"]},
        )

    assert resp.status_code == 200, resp.text
    assert resp.json()["disaster_types"] == ["earthquake"]  # saved — this is advice, not a veto
    assert any("earthquake" in w for w in resp.json()["warnings"]), resp.json()
    assert any("earthquake" in r.getMessage() for r in caplog.records), "nothing logged"


async def test_a_disaster_type_a_field_uses_warns_about_nothing(client, db_session, redis):
    """The warning has to stay quiet when the label is right, or it is noise."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    db_session.add(
        StationPropertyConfig(
            station_type="shelter",
            property_name="淹水深度",
            data_type="number",
            disaster_types=["flood"],
        )
    )
    await db_session.commit()

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["flood"]},
    )

    assert resp.json()["warnings"] == []


async def test_a_ticket_field_does_not_silence_the_station_form_warning(client, db_session, caplog, redis):
    """`project_settings` scopes the station and task forms; ticket fields are not in scope.

    Counting `ticket_property_config` made the warning unreachable, since the migration seeds
    ticket fields for all six types — so "no station form has any radiation field" could never
    be reported (ADR-264).
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    db_session.add(
        TicketPropertyConfig(
            property_name="輻射劑量",
            data_type="number",
            disaster_types=["radiation"],
        )
    )
    await db_session.commit()

    with caplog.at_level(logging.WARNING):
        resp = await client.patch(
            SETTINGS_URL,
            headers=await _auth_header(redis, admin_uuid, role_uuid),
            json={"name": "花蓮 0816", "disaster_types": ["radiation"]},
        )

    assert resp.status_code == 200, resp.text
    assert any("radiation" in w for w in resp.json()["warnings"]), resp.json()


async def test_a_retired_disaster_type_does_not_block_an_unrelated_settings_write(client, db_session, redis):
    """Resending the stored list must not be refused by a type retired since it was saved.

    A `PATCH` carrying only `name` already worked; the same PATCH carrying the unchanged
    `disaster_types` was a 422, which is the shape a console form actually submits (ADR-266).
    """
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    headers = await _auth_header(redis, admin_uuid, role_uuid)
    await client.patch(
        SETTINGS_URL,
        headers=headers,
        json={"name": "花蓮 0816", "disaster_types": ["flood", "landslide"]},
    )
    await db_session.execute(text("UPDATE disaster_types SET is_active = false WHERE key = 'landslide'"))
    await db_session.commit()

    resp = await client.patch(
        SETTINGS_URL,
        headers=headers,
        json={"name": "花蓮 0817", "disaster_types": ["flood", "landslide"]},
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["disaster_types"] == ["flood", "landslide"]


async def test_configuring_the_disaster_before_its_fields_is_not_an_error(client, db_session, redis):
    """Warned about, never rejected: setting the disaster up first is a legitimate order."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)

    resp = await client.patch(
        SETTINGS_URL,
        headers=await _auth_header(redis, admin_uuid, role_uuid),
        json={"name": "花蓮 0816", "disaster_types": ["landslide"]},
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["warnings"]  # advisory
    assert await project_settings_repository.get_current_disaster_types(db_session) == ["landslide"]


async def test_one_patch_reads_the_settings_row_once(client, db_session, monkeypatch, redis):
    """The service already read the row to validate `name`; upsert must not read it again."""
    admin_uuid, role_uuid = await _make_project_admin(db_session)
    db_session.add(ProjectSettings(name="花蓮 0816"))
    await db_session.commit()
    calls = []
    original = project_settings_repository.get_singleton

    async def counting(db):
        calls.append(1)
        return await original(db)

    monkeypatch.setattr(project_settings_repository, "get_singleton", counting)

    resp = await client.patch(
        SETTINGS_URL, headers=await _auth_header(redis, admin_uuid, role_uuid), json={"started_at": None}
    )

    assert resp.status_code == 200, resp.text
    assert len(calls) == 1


async def test_retiring_a_field_does_not_require_restating_its_type(db):
    """`is_active=False` alone must retire a field, leaving its definition alone (ADR-168).

    While `data_type` was mandatory, retiring meant resending it, and a stale or guessed
    value silently redefined the field at the same time.
    """
    await station_property_config_repository.upsert(
        db,
        station_type="shelter",
        property_name="收容人數",
        data_type="number",
        enum_options=["a", "b"],
        label="收容人數",
        sort_order=3,
    )

    retired = await station_property_config_repository.upsert(
        db,
        station_type="shelter",
        property_name="收容人數",
        is_active=False,
    )

    assert retired.is_active is False
    assert retired.data_type == "number"  # untouched
    assert retired.enum_options == ["a", "b"]
    assert retired.label == "收容人數"
    assert retired.sort_order == 3


async def test_creating_a_field_still_requires_a_data_type(db):
    """The column is NOT NULL — omitting it on creation is a client error, not a 500."""
    with pytest.raises(PropertyConfigValidationError):
        await station_property_config_repository.upsert(
            db,
            station_type="shelter",
            property_name="全新欄位",
            label="沒有型別",
        )


async def test_retiring_a_task_field_behaves_the_same(db):
    """The task side shares the code path; pin it so the two cannot drift."""
    await task_property_config_repository.upsert(
        db,
        task_type="rescue",
        property_name="樓層",
        data_type="number",
    )

    retired = await task_property_config_repository.upsert(
        db,
        task_type="rescue",
        property_name="樓層",
        is_active=False,
    )

    assert retired.is_active is False
    assert retired.data_type == "number"


async def test_the_settings_row_is_never_soft_deleted(db):
    """ADR-090: the singleton is updated, never deleted — which is why TimestampMixin is out.

    The mixin brings `delete_at` along with the two timestamp columns, and a soft-delete flag
    on a row that can only ever be updated is a state nothing knows how to read. Pinning the
    absence keeps the hand-written columns from reading as accidental drift.
    """
    from app.models.base import TimestampMixin

    assert TimestampMixin not in ProjectSettings.__mro__
    assert not hasattr(ProjectSettings, "delete_at")
    assert hasattr(ProjectSettings, "created_at") and hasattr(ProjectSettings, "updated_at")
