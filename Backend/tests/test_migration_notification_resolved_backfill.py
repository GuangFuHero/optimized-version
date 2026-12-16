"""Migration b7f0c2a914de: backfill `resolved_at` for already-closed applications.

The upgrade adds `resolved_at` and marks the `role_request_submitted` notices of applications that
were already closed (approved, rejected or withdrawn) before the deploy, using the request's
`closed_at`, and sets `read` without overwriting a recipient's own earlier `read_at`. A pending
application, a notice of another type, and a soft-deleted notice are all left untouched. Downgrade
drops the column.
"""

import asyncio
import os
import sys
import uuid as _uuid
from datetime import UTC, datetime

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.conftest import _ADMIN_DB_URL, TEST_DB_URL

_BEFORE = "162b65c8ff5f"
_REVISION = "b7f0c2a914de"
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Distinct per status, so each notice's resolved_at must match its own request's closed_at, not a
# shared constant. The rejected notice is read earlier than its request closed, to show read_at is
# kept, not overwritten.
_CLOSED = {
    "approved": datetime(2026, 11, 1, 2, 0, tzinfo=UTC),
    "rejected": datetime(2026, 11, 2, 2, 0, tzinfo=UTC),
    "withdrawn": datetime(2026, 11, 3, 2, 0, tzinfo=UTC),
}
_ALREADY_READ_AT = datetime(2026, 10, 15, 2, 0, tzinfo=UTC)


async def _alembic(url: str, *args: str) -> tuple[int, str]:
    """Run alembic against `url` in a subprocess; returns its exit code and what it wrote to stderr."""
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
    _, stderr = await process.communicate()
    return process.returncode, stderr.decode()


async def _user(conn, recipient: str) -> None:
    await conn.execute(
        text("INSERT INTO users (uuid, name, credibility_score) VALUES (:u, '收件人', 50)"),
        {"u": recipient},
    )


async def _request(conn, req_uuid: str, *, status: str, closed_at: datetime | None, created_by: str) -> None:
    """A data_auditor application: no team and no phone, which clears ck_role_requests_target."""
    await conn.execute(
        text(
            "INSERT INTO role_requests (uuid, requested_role, reason, status, closed_at, created_by)"
            " VALUES (:u, 'data_auditor', '理由', :s, :c, :by)"
        ),
        {"u": req_uuid, "s": status, "c": closed_at, "by": created_by},
    )


async def _notice(
    conn,
    title: str,
    *,
    type_: str,
    ref_uuid: str,
    recipient: str,
    read: bool,
    read_at: datetime | None,
    delete_at: datetime | None = None,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO notifications"
            " (uuid, recipient_uuid, type, priority, title, body, read, read_at, ref_type, ref_uuid,"
            " delete_at)"
            " VALUES (gen_random_uuid(), :rcpt, :ty, 'medium', :t, '內容', :r, :at, 'role_request',"
            " :ref, :del)"
        ),
        {
            "rcpt": recipient,
            "ty": type_,
            "t": title,
            "r": read,
            "at": read_at,
            "ref": ref_uuid,
            "del": delete_at,
        },
    )


async def _state(conn, title: str) -> dict:
    row = (
        await conn.execute(
            text("SELECT read, read_at, resolved_at FROM notifications WHERE title = :t"),
            {"t": title},
        )
    ).one()
    return {"read": row[0], "read_at": row[1], "resolved_at": row[2]}


async def _run() -> dict:
    db_name = f"{TEST_DB_URL.rsplit('/', 1)[-1]}_notification_resolved_backfill"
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
        assert (await _alembic(url, "upgrade", _BEFORE))[0] == 0

        recipient = str(_uuid.uuid4())
        reqs = {name: str(_uuid.uuid4()) for name in ("pending", "approved", "rejected", "withdrawn")}
        async with engine.connect() as conn:
            await _user(conn, recipient)
            await _request(conn, reqs["pending"], status="pending", closed_at=None, created_by=recipient)
            for name in ("approved", "rejected", "withdrawn"):
                await _request(conn, reqs[name], status=name, closed_at=_CLOSED[name], created_by=recipient)
            # The three closed applications' submitted notices: the rejected one already read.
            await _notice(
                conn,
                "pending",
                type_="role_request_submitted",
                ref_uuid=reqs["pending"],
                recipient=recipient,
                read=False,
                read_at=None,
            )
            await _notice(
                conn,
                "approved",
                type_="role_request_submitted",
                ref_uuid=reqs["approved"],
                recipient=recipient,
                read=False,
                read_at=None,
            )
            await _notice(
                conn,
                "rejected",
                type_="role_request_submitted",
                ref_uuid=reqs["rejected"],
                recipient=recipient,
                read=True,
                read_at=_ALREADY_READ_AT,
            )
            await _notice(
                conn,
                "withdrawn",
                type_="role_request_submitted",
                ref_uuid=reqs["withdrawn"],
                recipient=recipient,
                read=False,
                read_at=None,
            )
            # A notice of another type, and a soft-deleted submitted notice: both out of the backfill.
            await _notice(
                conn,
                "approved_notice",
                type_="role_request_approved",
                ref_uuid=reqs["approved"],
                recipient=recipient,
                read=False,
                read_at=None,
            )
            await _notice(
                conn,
                "deleted",
                type_="role_request_submitted",
                ref_uuid=reqs["approved"],
                recipient=recipient,
                read=False,
                read_at=None,
                delete_at=_CLOSED["approved"],
            )

        code, stderr = await _alembic(url, "upgrade", _REVISION)
        assert code == 0, stderr
        async with engine.connect() as conn:
            notices = {
                title: await _state(conn, title)
                for title in ("pending", "approved", "rejected", "withdrawn", "approved_notice", "deleted")
            }

        down_code, down_stderr = await _alembic(url, "downgrade", _BEFORE)
        async with engine.connect() as conn:
            dropped = (
                await conn.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns"
                        " WHERE table_name = 'notifications' AND column_name = 'resolved_at'"
                    )
                )
            ).fetchall()
        return {
            "notices": notices,
            "closed": _CLOSED,
            "already_read_at": _ALREADY_READ_AT,
            "downgraded": down_code == 0,
            "down_stderr": down_stderr,
            "resolved_at_columns_after_downgrade": len(dropped),
        }
    finally:
        await engine.dispose()
        async with admin.connect() as conn:
            await conn.exec_driver_sql(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin.dispose()


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def outcome():
    """The database migrated up with the fixtures in place, then back down."""
    return await _run()


@pytest.mark.asyncio(loop_scope="module")
async def test_closed_applications_notices_are_marked_resolved(outcome):
    """Each closed application's submitted notice gets resolved_at = that request's own closed_at, read."""
    notices, closed = outcome["notices"], outcome["closed"]
    for name in ("approved", "rejected", "withdrawn"):
        assert notices[name]["resolved_at"] == closed[name]
        assert notices[name]["read"] is True


@pytest.mark.asyncio(loop_scope="module")
async def test_an_already_read_notice_keeps_its_read_at(outcome):
    """The rejected notice was read before its request closed; the backfill keeps that read_at."""
    rejected = outcome["notices"]["rejected"]
    assert rejected["read_at"] == outcome["already_read_at"]
    assert rejected["read_at"] != outcome["closed"]["rejected"]


@pytest.mark.asyncio(loop_scope="module")
async def test_an_unread_notice_gets_read_at_the_close_time(outcome):
    """A still-unread notice is marked read at the moment its application closed."""
    for name in ("approved", "withdrawn"):
        assert outcome["notices"][name]["read_at"] == outcome["closed"][name]


@pytest.mark.asyncio(loop_scope="module")
async def test_pending_wrong_type_and_deleted_notices_are_left_alone(outcome):
    """Only closed, non-deleted role_request_submitted notices move; the rest stay as they were."""
    notices = outcome["notices"]
    assert notices["pending"] == {"read": False, "read_at": None, "resolved_at": None}
    assert notices["approved_notice"] == {"read": False, "read_at": None, "resolved_at": None}
    assert notices["deleted"]["resolved_at"] is None
    assert notices["deleted"]["read"] is False


@pytest.mark.asyncio(loop_scope="module")
async def test_downgrade_drops_the_column(outcome):
    """Stepping back removes resolved_at again."""
    assert outcome["downgraded"] is True, outcome["down_stderr"]
    assert outcome["resolved_at_columns_after_downgrade"] == 0
