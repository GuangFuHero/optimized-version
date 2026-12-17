"""gov teams publish and close announcements and edit and publish the briefing: grant admin and member (BE-043)

Revision ID: a3d9c61f7b24
Revises: b7f0c2a914de
Create Date: 2026-12-17 10:00:00.000000

Carol, 2026-12-10 and 2026-12-17: a gov team's admins and members publish and close the emergency
announcements and edit and publish the volunteer briefing; deleting either stays super_admin's, and an
NGO team does neither. Gov and NGO teams share the team roles `admin` and `member`, so the roles get the
grants and `resolve_scope` keeps them to gov teams (GOV_TEAM_ROLE_ONLY_PERMS, ADR-468). The RBAC seed
writes them on a new database, but it is an additive bootstrap an existing database only sees when
someone re-runs it (ADR-055), so this revision writes them too (ADR-470).

Only missing grants are inserted: a grant someone already set at runtime through /admin/rbac keeps its
scope, and a database without the roles yet is left for the seed. No capability key is new.

Downgrade removes the team roles' grants of these capabilities at the scope this revision writes. Before
it neither role held any of them, so those are the only grants it can take.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3d9c61f7b24"
down_revision: str | Sequence[str] | None = "b7f0c2a914de"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROLES = ("admin", "member")
_KEYS = ("announcement.publish", "announcement.edit", "pre_departure.publish", "pre_departure.edit")
_SCOPE = "all"


_INSERT = sa.text(
    "INSERT INTO role_permission_assign (uuid, role_uuid, permission_uuid, scope) "
    "SELECT gen_random_uuid(), r.uuid, p.uuid, :scope FROM roles r, permissions p "
    "WHERE r.name = :role AND r.kind = 'team' AND p.key = :key "
    "ON CONFLICT ON CONSTRAINT uq_role_perm DO NOTHING"
)
_DELETE = sa.text(
    "DELETE FROM role_permission_assign WHERE scope = :scope "
    "AND permission_uuid IN (SELECT uuid FROM permissions WHERE key = :key) "
    "AND role_uuid IN (SELECT uuid FROM roles WHERE name = :role AND kind = 'team')"
)


def upgrade() -> None:
    """Insert each missing grant for the team roles `admin` and `member`."""
    for role in _ROLES:
        for key in _KEYS:
            op.execute(_INSERT.bindparams(scope=_SCOPE, role=role, key=key))


def downgrade() -> None:
    """Remove the team roles' grants this revision writes."""
    for role in _ROLES:
        for key in _KEYS:
            op.execute(_DELETE.bindparams(scope=_SCOPE, role=role, key=key))
