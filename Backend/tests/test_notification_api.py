"""Integration tests for Notification REST API endpoints."""

import uuid
from datetime import UTC, datetime
from typing import get_args
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.core import security
from app.main import app
from app.models.auth import User
from app.models.notification import Notification
from app.repositories.notification_repository import notification_repository
from app.schemas.notification import NotificationType
from app.services.notification_service import PARAM_KEYS


@pytest.fixture
def mock_user():
    """Create a mock logged-in User."""
    user = User(name="Test User")
    user.uuid = uuid.uuid4()
    return user


@pytest.fixture
def mock_notification(mock_user):
    """Create a mock Notification for the test user."""
    n = Notification(
        uuid=uuid.uuid4(),
        recipient_uuid=mock_user.uuid,
        actor_uuid=None,
        type="zone_assigned",
        priority="urgent",
        ref_type="work_zone",
        ref_uuid=uuid.uuid4(),
        title="⚠️ 緊急工作區指派",
        body="您的團隊已獲指派責任分區。",
        read=False,
        read_at=None,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )
    return n


@pytest.mark.asyncio
async def test_get_unread_count(mock_user):
    """Verify GET /api/v1/notifications/unread-count returns correct count and urgent flag."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    with patch(
        "app.api.v1.endpoints.notifications.notification_repository.get_unread_summary",
        new_callable=AsyncMock,
    ) as mock_summary:
        mock_summary.return_value = (3, True)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.get("/api/v1/notifications/unread-count")

        assert res.status_code == 200
        data = res.json()
        assert data["unread_count"] == 3
        assert data["has_urgent"] is True

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_list_notifications(mock_user, mock_notification):
    """Verify GET /api/v1/notifications returns paginated list."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    with (
        patch(
            "app.api.v1.endpoints.notifications.notification_repository.list_for_recipient",
            new_callable=AsyncMock,
        ) as mock_list,
        patch(
            "app.api.v1.endpoints.notifications.notification_repository.count_for_recipient",
            new_callable=AsyncMock,
        ) as mock_count,
    ):
        mock_list.return_value = [mock_notification]
        mock_count.return_value = 1

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.get("/api/v1/notifications?page=1&page_size=20")

        assert res.status_code == 200
        data = res.json()
        assert data["total"] == 1
        assert data["page"] == 1
        assert data["page_size"] == 20
        assert data["has_more"] is False
        assert len(data["items"]) == 1
        assert data["items"][0]["title"] == "⚠️ 緊急工作區指派"
        assert data["items"][0]["priority"] == "urgent"
        # The 「已處理」 status rides along in the contract, false until the application is closed.
        assert data["items"][0]["resolved"] is False
        assert data["items"][0]["resolved_at"] is None

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_mark_notification_read_success(mock_user, mock_notification):
    """Verify PATCH /api/v1/notifications/{uuid}/read marks notification read."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    mock_notification.read = True
    mock_notification.read_at = datetime.now(UTC)

    with patch(
        "app.api.v1.endpoints.notifications.notification_repository.mark_as_read",
        new_callable=AsyncMock,
    ) as mock_mark:
        mock_mark.return_value = mock_notification

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.patch(f"/api/v1/notifications/{mock_notification.uuid}/read")

        assert res.status_code == 200
        data = res.json()
        assert data["read"] is True

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_mark_notification_read_not_found(mock_user):
    """Verify PATCH /api/v1/notifications/{uuid}/read returns 404 for invalid/unauthorized notification."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    with patch(
        "app.api.v1.endpoints.notifications.notification_repository.mark_as_read",
        new_callable=AsyncMock,
    ) as mock_mark:
        mock_mark.return_value = None

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.patch(f"/api/v1/notifications/{uuid.uuid4()}/read")

        assert res.status_code == 404
        assert res.json()["detail"] == "通知不存在或無權限操作"

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_mark_all_notifications_read(mock_user):
    """Verify PATCH /api/v1/notifications/read-all marks all unread notifications."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    with patch(
        "app.api.v1.endpoints.notifications.notification_repository.mark_all_as_read",
        new_callable=AsyncMock,
    ) as mock_mark_all:
        mock_mark_all.return_value = 5

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.patch("/api/v1/notifications/read-all")

        assert res.status_code == 200
        data = res.json()
        assert data["updated_count"] == 5

    app.dependency_overrides.clear()


def test_notification_type_whitelist_matches_param_keys():
    """Keep the API query whitelist aligned with every notification type the service dispatches."""
    assert set(get_args(NotificationType)) == set(PARAM_KEYS)


@pytest.mark.asyncio
async def test_list_notifications_forwards_types_filter(mock_user, mock_notification):
    """Verify GET /api/v1/notifications passes repeated types query params to the repository."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    try:
        with (
            patch(
                "app.api.v1.endpoints.notifications.notification_repository.list_for_recipient",
                new_callable=AsyncMock,
            ) as mock_list,
            patch(
                "app.api.v1.endpoints.notifications.notification_repository.count_for_recipient",
                new_callable=AsyncMock,
            ) as mock_count,
        ):
            mock_list.return_value = [mock_notification]
            mock_count.return_value = 1

            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
                res = await ac.get(
                    "/api/v1/notifications",
                    params=[("types", "zone_assigned"), ("types", "station_assigned")],
                )

            assert res.status_code == 200
            assert mock_list.await_args.kwargs["types"] == ["zone_assigned", "station_assigned"]
            assert mock_count.await_args.kwargs["types"] == ["zone_assigned", "station_assigned"]
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_get_unread_count_forwards_types_filter(mock_user):
    """Verify GET /api/v1/notifications/unread-count passes types query params to the repository."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    try:
        with patch(
            "app.api.v1.endpoints.notifications.notification_repository.get_unread_summary",
            new_callable=AsyncMock,
        ) as mock_summary:
            mock_summary.return_value = (2, False)

            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
                res = await ac.get(
                    "/api/v1/notifications/unread-count",
                    params=[("types", "task_claimed"), ("types", "task_full")],
                )

            assert res.status_code == 200
            assert res.json() == {"unread_count": 2, "has_urgent": False}
            assert mock_summary.await_args.kwargs["types"] == ["task_claimed", "task_full"]
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/v1/notifications", "/api/v1/notifications/unread-count"])
async def test_rejects_unknown_notification_type(mock_user, path):
    """Reject notification types outside the whitelist with 422 before hitting the repository."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.get(path, params=[("types", "not_a_real_type")])

        assert res.status_code == 422
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/v1/notifications", "/api/v1/notifications/unread-count"])
async def test_rejects_excessive_notification_types_count(mock_user, path):
    """Reject requests with more than 50 types query parameters."""
    app.dependency_overrides[security.get_current_user] = lambda: mock_user
    mock_db = AsyncMock()
    app.dependency_overrides[security.get_db] = lambda: mock_db

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            res = await ac.get(path, params=[("types", "zone_assigned")] * 51)

        assert res.status_code == 422
    finally:
        app.dependency_overrides.clear()


async def _seed_filter_rows(db, recipient_uuid, other_uuid):
    """Seed the rows the type filter is measured against.

    Four unread `task_claimed` for the recipient, one of them urgent, plus rows a filtered
    query must leave out: a read one, a soft-deleted one, another type, and another user's.
    """
    rows = [
        Notification(
            recipient_uuid=recipient_uuid,
            type="task_claimed",
            priority="urgent" if urgent else "normal",
            title="任務已被認領",
            body="志工認領了你的任務。",
            read=False,
        )
        for urgent in (True, False, False, False)
    ]
    rows += [
        Notification(
            recipient_uuid=recipient_uuid,
            type="task_claimed",
            priority="normal",
            title="已讀的任務通知",
            body="已經看過了。",
            read=True,
            read_at=datetime.now(UTC),
        ),
        Notification(
            recipient_uuid=recipient_uuid,
            type="task_claimed",
            priority="urgent",
            title="已刪除的任務通知",
            body="已經刪掉了。",
            read=False,
            delete_at=datetime.now(UTC),
        ),
        Notification(
            recipient_uuid=recipient_uuid,
            type="resource_station_updated",
            priority="urgent",
            title="站點已更新",
            body="另一個類型，篩選時不該被算進來。",
            read=False,
        ),
        Notification(
            recipient_uuid=other_uuid,
            type="task_claimed",
            priority="urgent",
            title="別人的任務通知",
            body="別的收件者，不該被算進來。",
            read=False,
        ),
    ]
    db.add_all(rows)
    await db.commit()


@pytest.mark.asyncio
async def test_type_filter_agrees_across_unread_queries(db):
    """The `types` filter narrows all three unread reads to the same rows, urgent flag included.

    Counts what the bell, its badge and the drawer each ask for against seeded rows, so a filter
    that silently stopped narrowing would be caught here rather than passing on mocked calls.
    """
    recipient = User(name="收件者")
    other = User(name="另一個使用者")
    db.add_all([recipient, other])
    await db.flush()
    recipient_uuid, other_uuid = recipient.uuid, other.uuid
    await _seed_filter_rows(db, recipient_uuid, other_uuid)

    types = ["task_claimed"]
    summary = await notification_repository.get_unread_summary(db, recipient_uuid=recipient_uuid, types=types)
    count = await notification_repository.count_for_recipient(
        db, recipient_uuid=recipient_uuid, unread_only=True, types=types
    )
    listed = await notification_repository.list_for_recipient(
        db, recipient_uuid=recipient_uuid, unread_only=True, types=types
    )

    # Four unread `task_claimed`, one urgent; the read, soft-deleted, other-type and
    # other-recipient rows are all left out.
    assert summary == (4, True)
    assert count == 4
    assert len(listed) == 4
    assert {row.type for row in listed} == {"task_claimed"}
    assert all(row.recipient_uuid == recipient_uuid for row in listed)


@pytest.mark.asyncio
async def test_type_filter_without_urgent_rows_reports_no_urgent(db):
    """A filter that selects only non-urgent types reports `has_urgent` false.

    The seeded urgent rows are all of other types, so a filter that stopped narrowing would
    find one and flip the flag.
    """
    recipient = User(name="收件者")
    other = User(name="另一個使用者")
    db.add_all([recipient, other])
    await db.flush()
    recipient_uuid, other_uuid = recipient.uuid, other.uuid
    await _seed_filter_rows(db, recipient_uuid, other_uuid)

    db.add(
        Notification(
            recipient_uuid=recipient_uuid,
            type="task_full",
            priority="normal",
            title="任務人數已滿",
            body="不緊急。",
            read=False,
        )
    )
    await db.commit()

    summary = await notification_repository.get_unread_summary(
        db, recipient_uuid=recipient_uuid, types=["task_full"]
    )

    assert summary == (1, False)


@pytest.mark.asyncio
async def test_empty_type_filter_matches_nothing(db):
    """An empty `types` sequence selects no type at all, unlike an omitted one."""
    recipient = User(name="收件者")
    other = User(name="另一個使用者")
    db.add_all([recipient, other])
    await db.flush()
    recipient_uuid, other_uuid = recipient.uuid, other.uuid
    await _seed_filter_rows(db, recipient_uuid, other_uuid)

    assert await notification_repository.get_unread_summary(db, recipient_uuid=recipient_uuid, types=[]) == (
        0,
        False,
    )
    assert (
        await notification_repository.count_for_recipient(
            db, recipient_uuid=recipient_uuid, unread_only=True, types=[]
        )
        == 0
    )
    assert (
        await notification_repository.list_for_recipient(
            db, recipient_uuid=recipient_uuid, unread_only=True, types=[]
        )
        == []
    )

    # Omitting the filter asks for every type: the five unread rows of any type.
    assert await notification_repository.get_unread_summary(db, recipient_uuid=recipient_uuid) == (5, True)
