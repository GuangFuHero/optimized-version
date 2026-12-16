"""notifications: add `resolved_at` for the 「已處理」 status

Revision ID: b7f0c2a914de
Revises: 162b65c8ff5f
Create Date: 2026-12-12 21:00:00.000000

When one reviewer closes a role request, the same `role_request_submitted` notice sits unactioned
in every other reviewer's list. A single `resolved_at` timestamp lets the front end show 「已處理」
without re-checking the request, kept apart from `read` (which only means a recipient opened it);
the boolean `resolved` is derived from `resolved_at` in the model, not stored, so there is no second
copy of the fact to keep in step and no CHECK.

The column is additive and nullable. One backfill then marks the notices of applications that were
already closed before this deploys, using the request's `closed_at`, so they do not look like open
to-dos once the front end reads 「已處理」 from this column. Downgrade drops the column, which drops
the backfilled values with it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7f0c2a914de"
down_revision: str | Sequence[str] | None = "162b65c8ff5f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add `resolved_at`, index the unresolved submitted notices, and backfill closed applications."""
    op.add_column(
        "notifications",
        sa.Column(
            "resolved_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="申請結案、這則被標為已處理的時間",
        ),
    )
    # Every close path (the backfill below, and each later approve/reject/withdraw/suspension) updates
    # the still-open role_request_submitted notices by ref_uuid. A partial index on exactly those rows
    # keeps that lookup off a full scan of notifications as the table grows.
    op.create_index(
        "ix_notifications_role_request_submitted_unresolved",
        "notifications",
        ["ref_uuid"],
        unique=False,
        postgresql_where=sa.text("type = 'role_request_submitted' AND resolved_at IS NULL"),
    )
    # Applications closed before this deploys left their reviewers' 「等你處理」 notice unresolved and
    # unread. Mark them with the request's closed_at (read_at only if it was still unread), so they do
    # not read as open to-dos once the front end shows 「已處理」 from resolved_at.
    op.execute(
        sa.text(
            """
            UPDATE notifications AS n
            SET resolved_at = rr.closed_at,
                read = true,
                read_at = COALESCE(n.read_at, rr.closed_at)
            FROM role_requests AS rr
            WHERE n.type = 'role_request_submitted'
              AND n.ref_uuid = rr.uuid
              AND rr.status <> 'pending'
              AND rr.closed_at IS NOT NULL
              AND n.resolved_at IS NULL
              AND n.delete_at IS NULL
            """
        )
    )


def downgrade() -> None:
    """Drop the partial index and the column; the backfilled values go with it."""
    op.drop_index("ix_notifications_role_request_submitted_unresolved", table_name="notifications")
    op.drop_column("notifications", "resolved_at")
