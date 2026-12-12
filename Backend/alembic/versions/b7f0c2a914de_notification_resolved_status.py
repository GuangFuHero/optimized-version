"""notifications: add `resolved` / `resolved_at` for the 「已處理」 status

Revision ID: b7f0c2a914de
Revises: 162b65c8ff5f
Create Date: 2026-12-12 21:00:00.000000

When one reviewer closes a role request, the same `role_request_submitted` notice sits unactioned
in every other reviewer's list. A new `resolved` flag (with its `resolved_at` timestamp) lets the
front end show 「已處理」 without re-checking the request, kept apart from `read` (which only means a
recipient opened it). Both columns are additive: existing rows get `resolved=false`, `resolved_at`
null, which already satisfies the CHECK, so no backfill is needed. The CHECK pairs the two the way
`ck_notifications_read_matches_read_at` pairs `read`/`read_at`. Downgrade drops the CHECK then the
columns.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7f0c2a914de"
down_revision: str | Sequence[str] | None = "162b65c8ff5f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECK = "ck_notifications_resolved_matches_resolved_at"
_RULE = "resolved = (resolved_at IS NOT NULL)"


def upgrade() -> None:
    """Add `resolved` / `resolved_at` and the CHECK that pairs them."""
    op.add_column(
        "notifications",
        sa.Column(
            "resolved",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
            comment="是否已由其他審核者處理（申請類通知）",
        ),
    )
    op.add_column(
        "notifications",
        sa.Column(
            "resolved_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="被標為已處理的時間",
        ),
    )
    op.create_check_constraint(_CHECK, "notifications", _RULE)


def downgrade() -> None:
    """Drop the CHECK and the two columns."""
    op.drop_constraint(_CHECK, "notifications", type_="check")
    op.drop_column("notifications", "resolved_at")
    op.drop_column("notifications", "resolved")
