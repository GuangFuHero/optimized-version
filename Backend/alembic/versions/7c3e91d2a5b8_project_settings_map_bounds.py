"""project_settings map bounds: the box the backend serves map tiles for

Revision ID: 7c3e91d2a5b8
Revises: 162b65c8ff5f
Create Date: 2026-12-06

Four nullable columns with no backfill: a deployment without bounds keeps serving the box its
`MAP_BOUNDS` setting names. One CHECK keeps the four set together or not at all; another holds them to
longitudes and latitudes on the globe with west < east and south < north, so a row written by SQL cannot
hold a box that matches nothing. Downgrade drops them, and with them any bounds that were set.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7c3e91d2a5b8"
down_revision: str | Sequence[str] | None = "162b65c8ff5f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the four edges, empty, with the all-or-none and range CHECKs."""
    op.add_column(
        "project_settings",
        sa.Column("map_bounds_west", sa.Float(), nullable=True, comment="地圖範圍西界的經度，例如 118.13"),
    )
    op.add_column(
        "project_settings",
        sa.Column("map_bounds_south", sa.Float(), nullable=True, comment="地圖範圍南界的緯度，例如 21.85"),
    )
    op.add_column(
        "project_settings",
        sa.Column("map_bounds_east", sa.Float(), nullable=True, comment="地圖範圍東界的經度，例如 122.10"),
    )
    op.add_column(
        "project_settings",
        sa.Column("map_bounds_north", sa.Float(), nullable=True, comment="地圖範圍北界的緯度，例如 26.40"),
    )
    op.create_check_constraint(
        "ck_project_settings_map_bounds_all_or_none",
        "project_settings",
        "(map_bounds_west IS NULL) = (map_bounds_south IS NULL)"
        " AND (map_bounds_west IS NULL) = (map_bounds_east IS NULL)"
        " AND (map_bounds_west IS NULL) = (map_bounds_north IS NULL)",
    )
    op.create_check_constraint(
        "ck_project_settings_map_bounds_range",
        "project_settings",
        "map_bounds_west BETWEEN -180 AND 180 AND map_bounds_east BETWEEN -180 AND 180"
        " AND map_bounds_south BETWEEN -90 AND 90 AND map_bounds_north BETWEEN -90 AND 90"
        " AND map_bounds_west < map_bounds_east AND map_bounds_south < map_bounds_north",
    )


def downgrade() -> None:
    """Drop them."""
    op.drop_constraint("ck_project_settings_map_bounds_range", "project_settings", type_="check")
    op.drop_constraint("ck_project_settings_map_bounds_all_or_none", "project_settings", type_="check")
    op.drop_column("project_settings", "map_bounds_north")
    op.drop_column("project_settings", "map_bounds_east")
    op.drop_column("project_settings", "map_bounds_south")
    op.drop_column("project_settings", "map_bounds_west")
