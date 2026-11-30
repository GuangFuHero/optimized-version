"""citizens add no stations: revoke the platform `user` role's station.add (ADR-464)

Revision ID: 7c1e5a9d3b20
Revises: 162b65c8ff5f
Create Date: 2026-11-30 14:30:00.000000

Stations are created in the back office only; the public site no longer offers it. The RBAC seed
no longer grants `user` station.add, but it is an additive bootstrap that never removes a grant
(ADR-055, ADR-064), so this revision takes it off an existing database.

It removes the role's grant at any scope. A direct grant to one account (ADR-073) is a super
admin's own decision and is left alone, and so are the back-office roles' grants. station.contribute,
through which a citizen suggests changes to a station, is not touched.

Downgrade puts back the `all` grant the role held before.
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7c1e5a9d3b20"
down_revision: str | Sequence[str] | None = "162b65c8ff5f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Remove the platform `user` role's station.add grant."""
    op.execute(
        "DELETE FROM role_permission_assign "
        "WHERE permission_uuid IN (SELECT uuid FROM permissions WHERE key = 'station.add') "
        "AND role_uuid IN (SELECT uuid FROM roles WHERE name = 'user' AND kind = 'platform')"
    )


def downgrade() -> None:
    """Grant the platform `user` role station.add at `all` again."""
    op.execute(
        "INSERT INTO role_permission_assign (uuid, role_uuid, permission_uuid, scope) "
        "SELECT gen_random_uuid(), r.uuid, p.uuid, 'all' FROM roles r, permissions p "
        "WHERE r.name = 'user' AND r.kind = 'platform' AND p.key = 'station.add' "
        "ON CONFLICT ON CONSTRAINT uq_role_perm DO NOTHING"
    )
