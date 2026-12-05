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
