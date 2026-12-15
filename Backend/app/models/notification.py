"""SQLAlchemy ORM model for user notifications."""

import uuid as _uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPKMixin


class Notification(Base, UUIDPKMixin, TimestampMixin):
    """ORM model representing an in-app notification for a user."""

    __tablename__ = "notifications"

    recipient_uuid: Mapped[_uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.uuid", ondelete="CASCADE"),
        nullable=False,
        comment="接收通知的使用者 UUID",
    )
    actor_uuid: Mapped[_uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.uuid", ondelete="SET NULL"),
        nullable=True,
        comment="觸發此事件的使用者 UUID (系統觸發為 NULL)",
    )

    type: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        comment="通知類型；可能的值列在 Spec/Docs/er-diagram.md 的 notifications",
    )
    priority: Mapped[str] = mapped_column(
        String(20),
        default="medium",
        server_default="medium",
        nullable=False,
        comment="優先級: urgent / high / medium / info",
    )

    # 多型引用 (Polymorphic Reference)，避免寫死前端 URL
    ref_type: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
        comment="關聯實體類型: work_zone / ticket_task / station / announcement",
    )
    ref_uuid: Mapped[_uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        nullable=True,
        comment="關聯實體之 UUID",
    )

    title: Mapped[str] = mapped_column(
        String(200),
        nullable=False,
        comment="通知標題",
    )
    body: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        comment="通知內文",
    )
    params: Mapped[dict | None] = mapped_column(
        JSONB,
        nullable=True,
        comment="前端組句子用的值，各 type 的 key 見 PARAM_KEYS；舊通知為 NULL，照 title/body 顯示",
    )

    read: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        server_default="false",
        nullable=False,
        comment="是否已讀",
    )
    read_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="已讀時間",
    )

    # 「已處理」：這筆申請已結案（通過、退回或撤回），審核者那則「等你處理」不用再處理，與「我自己
    # 點開讀了」(read) 分開。只有申請類通知會被標。只存時間戳，布林 `resolved` 由它衍生（不另存一欄，
    # 避免與時間戳重複，見正規化文件）。
    resolved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="申請結案、這則被標為已處理的時間",
    )

    @property
    def resolved(self) -> bool:
        """Whether the application this notice is about has been closed; derived from resolved_at."""
        return self.resolved_at is not None

    def __init__(self, **kwargs):
        """Initialize notification model with default uuid, priority, and read status."""
        kwargs.setdefault("uuid", _uuid.uuid4())
        kwargs.setdefault("priority", "medium")
        kwargs.setdefault("read", False)
        super().__init__(**kwargs)

    # 複合索引：優化高頻未讀數統計與分頁排序
    __table_args__ = (
        Index(
            "ix_notifications_recipient_unread",
            "recipient_uuid",
            "read",
            "delete_at",
        ),
        Index(
            "ix_notifications_recipient_created",
            "recipient_uuid",
            "created_at",
        ),
        # Partial index for the close paths (approve/reject/withdraw/suspension and the backfill), which
        # look up a request's still-open reviewer notices by ref_uuid; keeps that off a full table scan.
        Index(
            "ix_notifications_role_request_submitted_unresolved",
            "ref_uuid",
            postgresql_where=text("type = 'role_request_submitted' AND resolved_at IS NULL"),
        ),
        # `read` repeats `read_at`, kept for the unread index above; the database holds them together.
        CheckConstraint("read = (read_at IS NOT NULL)", name="ck_notifications_read_matches_read_at"),
    )
