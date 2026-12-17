"""Migration a3d9c61f7b24: existing databases give the team roles the publishing grants (BE-043, ADR-470).

Built like tests/test_migration_data_auditor_no_export.py: a deployed database where super_admin holds
the announcement and briefing capabilities, two team-role grants were already set at runtime through
/admin/rbac (one narrowed to `own`, one at `all`), and one account holds a direct grant. The upgrade must
add the missing team-role grants at `all` and leave every other grant as it was; the downgrade must take
back only the rows the upgrade inserted, the runtime `all` grant included in what stays (CodeRabbit on
#385).
"""

import asyncio
import os
import sys

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.conftest import _ADMIN_DB_URL, TEST_DB_URL

# The revision this one chains off (BE-040b, resolved notifications).
_BEFORE = "b7f0c2a914de"
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_KEYS = (
    "announcement.publish",
    "announcement.edit",
    "announcement.delete",
    "pre_departure.publish",
    "pre_departure.edit",
    "pre_departure.delete",
)
_PUBLISHING = ("announcement.publish", "announcement.edit", "pre_departure.publish", "pre_departure.edit")


async def _alembic(url: str, *args: str) -> None:
    """Run alembic against `url` in a subprocess, failing the test on an error."""
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "alembic",
        *args,
        cwd=_BACKEND_DIR,
        env={**os.environ, "SQLALCHEMY_DATABASE_URL": url},
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await process.communicate()
    if process.returncode != 0:
        pytest.fail(f"alembic {' '.join(args)} failed:\n{stdout.decode()}\n{stderr.decode()}")


async def _grants(conn) -> set[tuple[str, str, str]]:
    """(holder, key, scope) of every grant of the six keys, by role name or by user name."""
    keys = ", ".join(f"'{key}'" for key in _KEYS)
    roles = await conn.execute(
        text(
            "SELECT r.name, p.key, a.scope FROM role_permission_assign a"
            " JOIN roles r ON r.uuid = a.role_uuid JOIN permissions p ON p.uuid = a.permission_uuid"
            f" WHERE p.key IN ({keys})"
        )
    )
    users = await conn.execute(
        text(
            "SELECT u.name, p.key, a.scope FROM user_permission_assign a"
            " JOIN users u ON u.uuid = a.user_uuid JOIN permissions p ON p.uuid = a.permission_uuid"
            f" WHERE p.key IN ({keys})"
        )
    )
    return set(roles.all()) | set(users.all())


def _role_grant(role: str, key: str, scope: str) -> str:
    return (
        "INSERT INTO role_permission_assign (uuid, role_uuid, permission_uuid, scope)"
        f" SELECT gen_random_uuid(), r.uuid, p.uuid, '{scope}' FROM roles r, permissions p"
        f" WHERE r.name = '{role}' AND p.key = '{key}'"
    )


_DEPLOYED = [
    *(_role_grant("super_admin", key, "all") for key in _KEYS),
    _role_grant("admin", "announcement.edit", "own"),  # set at runtime before the upgrade
    _role_grant("member", "pre_departure.edit", "all"),  # set at runtime at the scope the upgrade writes
    "INSERT INTO users (uuid, name, credibility_score) VALUES (gen_random_uuid(), '特例', 50)",
    (
        "INSERT INTO user_permission_assign (uuid, user_uuid, permission_uuid, scope)"
        " SELECT gen_random_uuid(), u.uuid, p.uuid, 'all' FROM users u, permissions p"
        " WHERE u.name = '特例' AND p.key = 'announcement.publish'"
    ),
]


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def outcome():
    """A deployed database, migrated up and back."""
    db_name = f"{TEST_DB_URL.rsplit('/', 1)[-1]}_gov_publish"
    url = TEST_DB_URL.rsplit("/", 1)[0] + "/" + db_name
    admin = create_async_engine(_ADMIN_DB_URL, isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        await conn.exec_driver_sql(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await conn.exec_driver_sql(f'CREATE DATABASE "{db_name}"')
    engine = create_async_engine(url, isolation_level="AUTOCOMMIT")
    try:
        async with engine.connect() as conn:
            await conn.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS postgis")
            await conn.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        await _alembic(url, "upgrade", _BEFORE)
        async with engine.connect() as conn:
            for name, kind in (("super_admin", "platform"), ("admin", "team"), ("member", "team")):
                await conn.execute(
                    text("INSERT INTO roles (uuid, name, kind) VALUES (gen_random_uuid(), :n, :k)"),
                    {"n": name, "k": kind},
                )
            for key in _KEYS:
                await conn.execute(
                    text(
                        "INSERT INTO permissions (uuid, key) VALUES (gen_random_uuid(), :k)"
                        " ON CONFLICT DO NOTHING"
                    ),
                    {"k": key},
                )
            for statement in _DEPLOYED:
                await conn.execute(text(statement))
        async with engine.connect() as conn:
            deployed = await _grants(conn)
        await _alembic(url, "upgrade", "head")
        async with engine.connect() as conn:
            upgraded = await _grants(conn)
        await _alembic(url, "downgrade", _BEFORE)
        async with engine.connect() as conn:
            downgraded = await _grants(conn)
        return {"deployed": deployed, "upgraded": upgraded, "downgraded": downgraded}
    finally:
        await engine.dispose()
        async with admin.connect() as conn:
            await conn.exec_driver_sql(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin.dispose()


@pytest.mark.asyncio(loop_scope="module")
async def test_the_team_roles_gain_the_publishing_grants_they_lacked(outcome):
    """The team roles hold the four at `all`; a scope set at runtime stays; nothing else changes."""
    added = {
        (role, key, "all")
        for role in ("admin", "member")
        for key in _PUBLISHING
        if (role, key) not in {("admin", "announcement.edit"), ("member", "pre_departure.edit")}
    }
    assert outcome["upgraded"] == outcome["deployed"] | added


@pytest.mark.asyncio(loop_scope="module")
async def test_no_team_role_gains_a_delete(outcome):
    """Deleting stays super_admin's (Carol, 2026-12-17)."""
    deletes = {grant for grant in outcome["upgraded"] if grant[1].endswith(".delete")}
    assert deletes == {
        ("super_admin", "announcement.delete", "all"),
        ("super_admin", "pre_departure.delete", "all"),
    }


@pytest.mark.asyncio(loop_scope="module")
async def test_stepping_back_takes_only_what_the_upgrade_wrote(outcome):
    """The downgrade leaves every deployed grant, the runtime `all` one included."""
    assert outcome["downgraded"] == outcome["deployed"]
