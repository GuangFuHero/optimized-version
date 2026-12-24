"""project_settings map zoom on the vector map's scale

Revision ID: 498d7299db6e
Revises: 7c3e91d2a5b8
Create Date: 2026-12-24 10:57:46.498576

The vector map's zoom is one less than the old map's for the same scale, so a saved view's zoom moves
down by one and keeps showing the same area. The allowed range moves with it, from 7 to 18 to 6 to 17;
the downgrade moves both back.
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "498d7299db6e"
down_revision: str | Sequence[str] | None = "7c3e91d2a5b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RANGE = (
    "map_center_lat BETWEEN -90 AND 90 AND map_center_lng BETWEEN -180 AND 180 AND map_zoom BETWEEN {} AND {}"
)


def _move_zoom(shift: int, low: int, high: int) -> None:
    op.drop_constraint("ck_project_settings_map_view_range", "project_settings", type_="check")
    op.execute(f"UPDATE project_settings SET map_zoom = map_zoom + ({shift}) WHERE map_zoom IS NOT NULL")
    op.create_check_constraint(
        "ck_project_settings_map_view_range", "project_settings", _RANGE.format(low, high)
    )


def upgrade() -> None:
    """Move every saved zoom down by one and the allowed range to 6 to 17."""
    _move_zoom(-1, 6, 17)


def downgrade() -> None:
    """Move every saved zoom up by one and the allowed range back to 7 to 18."""
    _move_zoom(1, 7, 18)
