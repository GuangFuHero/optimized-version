"""Shared pytest fixtures for the auth test suite (db, seeded db, HTTP client, email capture)."""

import os

os.environ["ENV"] = "testing"
# Local Backend/.env sets AUTH_COOKIE_SECURE=false for plain-http localhost development; keep the
# test suite on the production default (True) regardless of whether a local .env file is present.
os.environ["AUTH_COOKIE_SECURE"] = "true"

# pytest-xdist (`-n N`) runs each worker in its own process and exports its name — gw0, gw1, … —
# before this module is imported; unset in a plain run. Tests empty the database tables and flush
# their Redis db, so two workers sharing either would wipe each other mid-test: each worker gets
# its own database (`<name>_gw0`, …) and its own Redis db index below.
_XDIST_WORKER = os.getenv("PYTEST_XDIST_WORKER")

# Dedicated Postgres test DB (env-driven). Resolved BEFORE any `app.*` import so the application
# engine (app.db.session) binds to the test DB, not the dev `postgres` maintenance DB. Session
# tests use the real app engine (no get_db override), so this is what keeps them off dev `postgres`.
_BASE_DB_URL = os.getenv(
    "TEST_DB_URL",
    "postgresql+asyncpg://postgres:postgres@localhost:5432/disaster_rescue_test",
)
TEST_DB_URL = f"{_BASE_DB_URL}_{_XDIST_WORKER}" if _XDIST_WORKER else _BASE_DB_URL
# Maintenance DB used to create the template and the per-worker databases.
_ADMIN_DB_URL = os.getenv(
    "TEST_ADMIN_DB_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/postgres"
)
_TEST_DB_NAME = TEST_DB_URL.rsplit("/", 1)[-1]
assert _TEST_DB_NAME not in (
    "",
    "postgres",
), "TEST_DB_URL must point at a dedicated test DB, never the 'postgres' maintenance DB (it gets wiped)"
# Point the application engine at the test DB before app.core.config / app.db.session import.
os.environ["SQLALCHEMY_DATABASE_URL"] = TEST_DB_URL

import re  # noqa: E402

import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
import redis.asyncio as aioredis  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app.core import security  # noqa: E402
from app.core.redis import get_redis  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.main import app  # noqa: E402
from app.messaging.email import get_email_sender  # noqa: E402
from app.messaging.sms import get_sms_sender  # noqa: E402
from app.models.auth import User  # noqa: E402
from app.models.rbac import Role, UserRoleAssign  # noqa: E402
from app.sso.google import get_google_verifier  # noqa: E402
from app.sso.line import get_line_verifier  # noqa: E402
from tests import db_reset  # noqa: E402
from tests.fakes import FakeGoogleVerifier, FakeLineVerifier  # noqa: E402

TEST_REDIS_URL = os.getenv("TEST_REDIS_URL", "redis://localhost:6379/15")  # dedicated logical DB
assert TEST_REDIS_URL.rsplit("/", 1)[-1] not in (
    "",
    "0",
), "TEST_REDIS_URL must use a non-0 db index (flushdb wipes it)"
if _XDIST_WORKER:
    # Redis has 16 logical dbs by default, so workers count down from the configured index:
    # gw0 keeps it, gw1 takes the one below, and so on. db 0 — where dev data lives — is never
    # reached; a run with more workers than indexes above it stops here instead.
    _redis_base, _redis_index = TEST_REDIS_URL.rsplit("/", 1)
    _worker_redis_index = int(_redis_index) - int(_XDIST_WORKER.removeprefix("gw"))
    assert _worker_redis_index >= 1, (
        f"{_XDIST_WORKER} has no Redis db left: TEST_REDIS_URL ends in /{_redis_index}, so at most "
        f"{_redis_index} workers fit. Pass a smaller -n."
    )
    TEST_REDIS_URL = f"{_redis_base}/{_worker_redis_index}"

_CODE_RE = re.compile(r"\b(\d{6})\b")


def pytest_collection_finish(session) -> None:
    """Stop a run whose collection split one test directory into two nodes.

    pytest 9 decides a fixture's visibility by node object, not node id (`_matchfactories` in
    _pytest/fixtures.py). Given `tests/test_graphql/a.py tests/b.py tests/test_graphql/c.py`
    it builds a second `test_graphql` node for `c.py`, so that directory's conftest — the
    autouse `setup_db`, its own `client` — never reaches `c.py`, which silently falls back to
    the `client` below. What surfaces is a missing role or "Future attached to a different
    loop", nowhere near the cause.
    """
    seen: dict[str, pytest.Directory] = {}
    for item in session.items:
        for node in item.listchain():
            if isinstance(node, pytest.Directory) and seen.setdefault(node.nodeid, node) is not node:
                raise pytest.UsageError(
                    f"{node.nodeid} was collected as two separate nodes, so its conftest fixtures "
                    "would reach only some of its tests. List the files of one directory next to "
                    "each other, or pass the directory itself."
                )


# The run's template database is built once, here or in the xdist controller, and each process
# that runs tests clones it (tests/db_reset.py). A worker never builds, and the controller of an
# xdist run never runs a test, so neither needs the other half.
def pytest_sessionstart(session) -> None:
    """Build the template from alembic (or the models), then this process's own database."""
    config = session.config
    if not hasattr(config, "workerinput"):
        db_reset.build_template(config, _BASE_DB_URL, _ADMIN_DB_URL)
    if not config.pluginmanager.has_plugin("dsession"):
        db_reset.create_worker_db(_BASE_DB_URL, _ADMIN_DB_URL, TEST_DB_URL)


def pytest_configure(config) -> None:
    """Register the database markers."""
    config.addinivalue_line(
        "markers", "own_db: run on a fresh copy of the template where schema changes are allowed"
    )
    config.addinivalue_line(
        "markers", "empty_db: start from empty tables, without the rows the migrations insert"
    )


# The disaster vocabulary the migrations seed. Fixtures seed it again, insert-if-missing, so a
# test also finds it when the template comes from the models (`TEST_SCHEMA=models`).
DISASTER_TYPES = [
    ("flood", "水災"),
    ("landslide", "土石流"),
    ("epidemic", "疫情"),
    ("radiation", "核／輻射"),
    ("fire", "火災"),
    ("earthquake", "地震"),
]


async def seed_disaster_types(session) -> None:
    """Add whichever of the six disaster types are missing (caller commits)."""
    from sqlalchemy.dialects.postgresql import insert

    from app.models.disaster_type import DisasterType

    await session.execute(
        insert(DisasterType)
        .values([{"key": key, "label": label} for key, label in DISASTER_TYPES])
        .on_conflict_do_nothing(index_elements=["key"])
    )


async def ensure_role(session, name: str, kind: str = "platform") -> Role:
    """The role called `name`, added if missing (caller commits)."""
    role = await session.scalar(select(Role).where(Role.name == name))
    if role is None:
        role = Role(name=name, kind=kind)
        session.add(role)
        await session.flush()
    return role


async def clear_audit_trail(session) -> None:
    """Delete every audit_logs row so far, past its append-only guard (caller commits).

    For tests that write the trail by hand: the audit triggers have already logged their setup.
    """
    await session.flush()
    await session.execute(text("SET LOCAL session_replication_role = replica"))
    await session.execute(text("DELETE FROM audit_logs"))
    await session.execute(text("SET LOCAL session_replication_role = origin"))


async def schema_has_role(name: str) -> bool:
    """Whether the test DB still holds a role called `name`.

    tests/test_graphql/ seeds its roles once and reuses them, while the `db`
    and `db_session` fixtures below empty every table for each test that uses them. Under
    pytest-xdist a worker can run any file between two others, so "already seeded" has to be
    looked up rather than remembered.
    """
    engine = create_async_engine(TEST_DB_URL, echo=False)
    try:
        async with engine.connect() as conn:
            return bool(
                await conn.scalar(
                    text("SELECT EXISTS (SELECT 1 FROM roles WHERE name = :name)"), {"name": name}
                )
            )
    finally:
        await engine.dispose()


def _session_factory(engine):
    """Sessions that flush only when told to, as the app's do (app/db/session.py).

    An autoflushing session writes whatever it holds before every query, so an action that changed
    a need and worked out the ticket's status without flushing first would get the right status
    here and the wrong one in production. `expire_on_commit` stays True, stricter than the app's
    False: read what you still need off an ORM object before anything commits.
    """
    return sessionmaker(engine, class_=AsyncSession, expire_on_commit=True, autoflush=False)


@pytest_asyncio.fixture
async def test_db_engine(request):
    """The engine `db` and `db_session` use: on this worker's database, freshly reset.

    The reset empties every table and puts back the rows the migrations inserted; `empty_db`
    leaves them out. `own_db` points the engine at a fresh copy of the template instead.
    """
    own = request.node.get_closest_marker("own_db") is not None
    own_name = f"{_TEST_DB_NAME}_own"
    if own:
        engine = create_async_engine(await db_reset.create_own_db(_BASE_DB_URL, _ADMIN_DB_URL, own_name))
    else:
        engine = create_async_engine(TEST_DB_URL)
        await db_reset.reset(engine, baseline=request.node.get_closest_marker("empty_db") is None)
    yield engine
    await engine.dispose()
    if own:
        await db_reset.drop_own_db(_ADMIN_DB_URL, own_name)


@pytest_asyncio.fixture
async def db(test_db_engine):
    """A session on a freshly reset test DB, holding only what the migrations inserted."""
    async with _session_factory(test_db_engine)() as session:
        yield session


@pytest_asyncio.fixture
async def db_session(test_db_engine):
    """A session on a freshly reset test DB, with the default `user` role and disaster types."""
    async with _session_factory(test_db_engine)() as session:
        await ensure_role(session, "user")
        await seed_disaster_types(session)
        await session.commit()
        yield session


async def token_for(redis, user_uuid, role=None, team=None) -> str:
    """Mint an access token backed by a real session (features 010 + 014).

    Two things make a production token work, and a test token has to have both:

    - an `act` claim naming the identity the session acts as (010). A bare
      `create_access_token(data={"sub": ...})` authenticates but holds no identity, which
      resolves to zero grants — correct fail-closed behaviour, but not what a test
      exercising permissions wants. Pass `role` (and `team`) to get one.
    - a live `session:{sid}` in Redis (014). `get_current_user` refuses a token whose
      session it cannot find, so a token minted without one authenticates nothing.

    Deliberately mints the same shape production does rather than letting tests bypass the
    session check: the check IS the feature, and revocation tests need a real session to
    revoke (ADR-105).

    `role=None` mints an authenticated token with no identity — for tests that only need
    "somebody is logged in" (linking an SSO account, setting a password, and so on).
    """
    from app.core.identity import encode_act
    from app.repositories.session_repository import SessionRepository

    act = None
    if role is not None:
        # Accepts a Role/Team instance or a plain uuid. Tests that create the role, then let
        # the request under test commit, would otherwise hand over an expired instance: the
        # session is expire_on_commit=True, so reading `.uuid` afterwards is a lazy reload
        # that AsyncSession cannot service. Passing the uuid captured up front sidesteps it.
        act = encode_act(
            str(getattr(role, "uuid", role)),
            str(getattr(team, "uuid", team)) if team is not None else None,
        )
    # The session records the identity too (ADR-188), so a refresh that does not name one
    # carries it forward. Passing it here keeps a test token the same shape as a real one;
    # without it the session would remember nothing and a refresh in a test would silently
    # fall back to the platform default.
    sid, _ = await SessionRepository(redis).create_session(str(user_uuid), "test", act=act)
    return create_access_token(data={"sub": str(user_uuid)}, sid=sid, act=act)


async def auth_headers_for(redis, user_uuid, role=None, team=None) -> dict:
    """Bearer headers for a token acting as the given identity, backed by a live session."""
    return {"Authorization": f"Bearer {await token_for(redis, user_uuid, role, team)}"}


async def sign_in(db, redis, name: str = "登入的人") -> tuple[str, str, str]:
    """A committed account holding the seeded `user` role, with a live session acting as it.

    Returns (user uuid, act, sid); mint the token with `create_access_token` so a test can shape
    it — expired, for another user, or as it is. Needs the `user` role `db_session` seeds.
    """
    from app.core.identity import encode_act
    from app.repositories.session_repository import SessionRepository

    role = (await db.execute(select(Role).where(Role.name == "user"))).scalar_one()
    account = User(name=name)
    db.add(account)
    await db.flush()
    db.add(UserRoleAssign(user_uuid=account.uuid, role_uuid=role.uuid))
    user_uuid, act = str(account.uuid), encode_act(str(role.uuid), None)
    await db.commit()
    sid, _ = await SessionRepository(redis).create_session(user_uuid, "test", act=act)
    return user_uuid, act, sid


@pytest.fixture(autouse=True)
def forget_tile_redis_failures(monkeypatch):
    """Start every test with the tile Redis not skipped, so a failed call does not skip it later."""
    from app.services import tile_proxy

    monkeypatch.setitem(tile_proxy._tile_redis_skip, "until", 0.0)


@pytest.fixture
def past_the_refresh_grace_period(monkeypatch):
    """Call it to move the session store's clock past the refresh grace period (ADR-330).

    A rotation stamps its claim with `session_repository._now`. Freezing that clock and stepping
    it forward is how a test reaches "replayed too late" without sleeping through the period.
    """
    import time

    from app.core.config import settings
    from app.repositories import session_repository

    now = {"t": time.time()}
    monkeypatch.setattr(session_repository, "_now", lambda: now["t"])

    def step() -> None:
        now["t"] += settings.REFRESH_REUSE_GRACE_SECONDS

    return step


def acting_as(user, role, team=None):
    """Attach the identity a real request would have resolved from the token (feature 010).

    Tests that build a `User` directly never go through `get_current_user`, so nothing sets
    `active_identity` — and without one the actor resolves to zero grants, which is the
    intended fail-closed behaviour but not what most tests are trying to exercise. Call this
    to say which identity the actor is acting as.

    `role` is a Role instance, `team` an optional Team; returns the user for chaining.
    """
    from app.core.identity import ActiveIdentity

    user.active_identity = ActiveIdentity(
        role_uuid=str(role.uuid),
        team_uuid=str(team.uuid) if team is not None else None,
        role_name=role.name,
        team_name=team.name if team is not None else None,
    )
    return user


class _Capturer:
    """Base capturer exposing the 6-digit code from the most recent message body."""

    def __init__(self):
        """Start with an empty message log."""
        self.messages = []

    @property
    def last_code(self):
        """Return the 6-digit code parsed from the most recent message body, or None."""
        if not self.messages:
            return None
        m = _CODE_RE.search(self.messages[-1][-1])  # body is the last tuple element
        return m.group(1) if m else None


class CaptureEmailSender(_Capturer):
    """Test EmailSender that records messages so tests can extract the verification code."""

    async def send(self, to, subject, html, text):
        """Record one outbound email instead of delivering it (text body parsed for the code)."""
        self.messages.append((to, subject, html, text))


class CaptureSmsSender(_Capturer):
    """Test SmsSender that records messages so tests can extract the verification code."""

    async def send(self, to, body):
        """Record one outbound SMS instead of delivering it."""
        self.messages.append((to, body))


@pytest_asyncio.fixture
async def redis():
    """One real redis (TEST_REDIS_URL, flushed per test) shared by the client fixture and by tests."""
    r = aioredis.from_url(TEST_REDIS_URL, decode_responses=False)
    await r.flushdb()
    yield r
    await r.flushdb()
    await r.aclose()


@pytest_asyncio.fixture
async def client(db_session, redis):
    """HTTP client with db + redis + email-sender overrides bound to ONE fake redis."""

    async def override_get_db():
        yield db_session

    app.dependency_overrides[security.get_db] = override_get_db
    app.dependency_overrides[get_redis] = lambda: redis
    # The GraphQL context reads redis off app.state, not through the dependency, because it
    # calls get_current_user directly rather than via FastAPI (ADR-102). Overriding only the
    # dependency would leave that path pointing at whatever the lifespan left behind — and
    # the lifespan does not run under ASGITransport, so it points at nothing.
    app.state.redis = redis
    app.dependency_overrides[get_google_verifier] = lambda: FakeGoogleVerifier()
    app.dependency_overrides[get_line_verifier] = lambda: FakeLineVerifier()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()
    del app.state.redis


@pytest_asyncio.fixture
async def fresh_app_engine():
    """Empty the app's own engine pool around a test that posts to /graphql through `client`.

    The GraphQL context opens its session through `get_db()` directly, not through the
    dependency `client` overrides, so it draws on the app engine's pool. A connection left
    there by another test belongs to that test's event loop and fails in any other —
    tests/test_graphql/conftest.py disposes the pool before each of its tests. Done afterwards
    too, so the test leaves nothing behind for the next.
    """
    from app.db.session import engine as app_engine

    await app_engine.dispose()
    yield
    await app_engine.dispose()


@pytest.fixture
def capture_email():
    """Override get_email_sender with a capturing double; exposes `.last_code`."""
    sender = CaptureEmailSender()
    app.dependency_overrides[get_email_sender] = lambda: sender
    yield sender
    app.dependency_overrides.pop(get_email_sender, None)


@pytest.fixture
def capture_sms():
    """Override get_sms_sender with a capturing double; exposes `.last_code`."""
    sender = CaptureSmsSender()
    app.dependency_overrides[get_sms_sender] = lambda: sender
    yield sender
    app.dependency_overrides.pop(get_sms_sender, None)
