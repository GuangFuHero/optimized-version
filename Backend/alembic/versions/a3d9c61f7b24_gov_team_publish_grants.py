"""gov teams publish and close announcements and edit and publish the briefing: grant admin and member

Revision ID: a3d9c61f7b24
Revises: b7f0c2a914de
Create Date: 2026-12-17 10:00:00.000000

A gov team's admins and members publish and close the emergency announcements and edit and publish the
volunteer briefing; deleting either stays super_admin's, and an NGO team does neither (ADR-467). Gov and
NGO teams share the team roles `admin` and `member`, so the roles get the grants and `resolve_scope`
keeps them to gov teams (GOV_TEAM_ROLE_ONLY_PERMS, ADR-468), a rule deployed before this revision
(ADR-473).

The RBAC seed also writes these grants, and scripts/deploy.sh runs it right after `alembic upgrade head`
on every deploy, so on that path the seed alone would add them. This revision writes them first so that
its downgrade can take them back: rows the seed inserts get random uuids, which no downgrade can tell
from a grant set at runtime (ADR-470).

Only missing grants are inserted: a grant someone already set at runtime through /admin/rbac keeps its
scope. A database whose team roles do not exist yet when this runs (a new one, whose roles the seed
creates after `upgrade head`) gets nothing here, and its downgrade then removes nothing. No capability
key is new.

Each row this revision inserts gets a uuid derived from the revision, role and key, md5 of
"a3d9c61f7b24/<role>/<key>" read as a uuid, so the downgrade removes those rows and no others: a grant
that existed before the upgrade has another uuid and stays, whatever its scope. One of these rows that a
super admin narrowed later (to `own` or `none`, which keeps its uuid) is still removed, as it did not
exist before the upgrade.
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
    "SELECT md5('a3d9c61f7b24/' || :role || '/' || :key)::uuid, r.uuid, p.uuid, :scope "
    "FROM roles r, permissions p "
    "WHERE r.name = :role AND r.kind = 'team' AND p.key = :key "
    "ON CONFLICT ON CONSTRAINT uq_role_perm DO NOTHING"
)
_DELETE = sa.text(
    "DELETE FROM role_permission_assign WHERE uuid = md5('a3d9c61f7b24/' || :role || '/' || :key)::uuid"
)


def upgrade() -> None:
    """Insert each missing grant for the team roles `admin` and `member`."""
    for role in _ROLES:
        for key in _KEYS:
            op.execute(_INSERT.bindparams(scope=_SCOPE, role=role, key=key))


def downgrade() -> None:
    """Remove the rows this revision inserted, and only those."""
    for role in _ROLES:
        for key in _KEYS:
            op.execute(_DELETE.bindparams(role=role, key=key))
