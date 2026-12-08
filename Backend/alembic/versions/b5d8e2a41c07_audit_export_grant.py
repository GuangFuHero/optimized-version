"""super admins export the audit log: register audit.export and grant it (ADR-414)

Revision ID: b5d8e2a41c07
Revises: ba24b9c49284
Create Date: 2026-10-28 12:00:00.000000

The RBAC seed writes the grant on a new database, but an existing database only sees the seed when
someone re-runs it (ADR-055), so this revision writes it too. Only a missing grant is inserted: one
set at runtime through /admin/rbac keeps its scope.

Downgrade removes `audit.export` with every grant of it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b5d8e2a41c07"
down_revision: str | Sequence[str] | None = "ba24b9c49284"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KEY = "audit.export"


def upgrade() -> None:
    """Register the key if missing, then grant it to super_admin at `all` if missing."""
    op.execute(
        sa.text(
            "INSERT INTO permissions (uuid, key) VALUES (gen_random_uuid(), :key) "
            "ON CONFLICT (key) DO NOTHING"
        ).bindparams(key=_KEY)
    )
    op.execute(
        sa.text(
            "INSERT INTO role_permission_assign (uuid, role_uuid, permission_uuid, scope) "
            "SELECT gen_random_uuid(), r.uuid, p.uuid, 'all' FROM roles r, permissions p "
            "WHERE r.name = 'super_admin' AND r.kind = 'platform' AND p.key = :key "
            "ON CONFLICT ON CONSTRAINT uq_role_perm DO NOTHING"
        ).bindparams(key=_KEY)
    )


def downgrade() -> None:
    """Drop the key and every grant of it."""
    for sql in (
        "DELETE FROM role_permission_assign WHERE permission_uuid IN "
        "(SELECT uuid FROM permissions WHERE key = :key)",
        "DELETE FROM user_permission_assign WHERE permission_uuid IN "
        "(SELECT uuid FROM permissions WHERE key = :key)",
        "DELETE FROM permissions WHERE key = :key",
    ):
        op.execute(sa.text(sql).bindparams(key=_KEY))
