"""Repository for Notification CRUD, unread counting, and bulk read updates."""

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import and_, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.repository.base import GenericRepository
from app.models.notification import Notification


class NotificationRepository(GenericRepository[Notification]):
    """Repository for querying, filtering, and updating in-app notifications."""

    def __init__(self):
        """Initialize with Notification as the managed ORM model."""
        super().__init__(Notification)

    async def list_for_recipient(
        self,
        db: AsyncSession,
        *,
        recipient_uuid: Any,
        skip: int = 0,
        limit: int = 20,
        unread_only: bool = False,
        types: Sequence[str] | None = None,
    ) -> list[Notification]:
        """List a user's notifications, urgent ones first, then newest first.

        Sorting on created_at alone let an urgent `zone_assigned` sink below whatever
        arrived after it — and the highest-volume trigger (createStation) is reachable by
        any logged-in account, so a busy hour buries exactly the notification the recipient
        must act on. Booleans sort false < true in Postgres, so DESC lifts urgent to the top
        and leaves every other priority in pure recency order.
        """
        conditions = [
            self.model.recipient_uuid == recipient_uuid,
            self.model.delete_at.is_(None),
        ]
        if unread_only:
            conditions.append(self.model.read.is_(False))
        if types is not None:
            conditions.append(self.model.type.in_(dict.fromkeys(types)))

        query = (
            select(self.model)
            .where(and_(*conditions))
            .order_by(
                (self.model.priority == "urgent").desc(),
                self.model.created_at.desc(),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await db.execute(query)
        return list(result.scalars().all())

    async def count_for_recipient(
        self,
        db: AsyncSession,
        *,
        recipient_uuid: Any,
        unread_only: bool = False,
        types: Sequence[str] | None = None,
    ) -> int:
        """Count notifications for a recipient."""
        conditions = [
            self.model.recipient_uuid == recipient_uuid,
            self.model.delete_at.is_(None),
        ]
        if unread_only:
            conditions.append(self.model.read.is_(False))
        if types is not None:
            conditions.append(self.model.type.in_(dict.fromkeys(types)))

        query = select(func.count()).select_from(self.model).where(and_(*conditions))
        return await db.scalar(query) or 0

    async def get_unread_summary(
        self,
        db: AsyncSession,
        *,
        recipient_uuid: Any,
        types: Sequence[str] | None = None,
    ) -> tuple[int, bool]:
        """Return (unread_count, has_urgent) in a single optimized aggregate query."""
        conditions = [
            self.model.recipient_uuid == recipient_uuid,
            self.model.read.is_(False),
            self.model.delete_at.is_(None),
        ]
        if types is not None:
            conditions.append(self.model.type.in_(dict.fromkeys(types)))

        query = select(
            func.count(self.model.uuid),
            func.bool_or(self.model.priority == "urgent"),
        ).where(and_(*conditions))
        result = await db.execute(query)
        row = result.one()
        count = row[0] or 0
        has_urgent = bool(row[1]) if row[1] is not None else False
        return count, has_urgent

    async def mark_as_read(
        self,
        db: AsyncSession,
        *,
        uuid: Any,
        recipient_uuid: Any,
    ) -> Notification | None:
        """Mark a single notification as read, strictly validating recipient ownership."""
        notification = await self.get_by_uuid_active(db, uuid)
        if not notification or str(notification.recipient_uuid) != str(recipient_uuid):
            return None

        if not notification.read:
            notification.read = True
            notification.read_at = datetime.now(UTC)
            await db.commit()
            await db.refresh(notification)
        return notification

    async def mark_all_as_read(
        self,
        db: AsyncSession,
        *,
        recipient_uuid: Any,
    ) -> int:
        """Mark all unread notifications for a recipient as read."""
        now = datetime.now(UTC)
        stmt = (
            update(self.model)
            .where(
                self.model.recipient_uuid == recipient_uuid,
                self.model.read.is_(False),
                self.model.delete_at.is_(None),
            )
            .values(read=True, read_at=now)
        )
        result = await db.execute(stmt)
        await db.commit()
        return result.rowcount


notification_repository = NotificationRepository()
