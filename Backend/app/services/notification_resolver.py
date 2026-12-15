"""Resolution logic mapping notification event scopes to concrete recipient user UUIDs."""

import uuid as _uuid
from typing import Any

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import GOV_MEMBER_ONLY_PERMS, GOV_TEAM_WIDENED_PERMS, TEAM_MEMBER_ROLE_NAME
from app.models.auth import User
from app.models.geo import Station
from app.models.rbac import (
    Permission,
    Role,
    RolePermissionAssign,
    UserPermissionAssign,
    UserRoleAssign,
)
from app.models.team import Team


def _team_reaches_station(team_uuid_col, station_uuid: str, gov_widened: bool):
    """EXISTS clause: the grant's live team runs the station, or is a gov team when `gov_widened`."""
    runs_it = Team.uuid == select(Station.team_uuid).where(Station.uuid == station_uuid).scalar_subquery()
    reach = (runs_it | (Team.type == "gov")) if gov_widened else runs_it
    return exists(select(1).where(Team.uuid == team_uuid_col, Team.delete_at.is_(None), reach))


def _active_gov_team(team_uuid_col):
    """EXISTS clause: the grant's team is a live, active gov team, as `security._acts_for_gov_team`."""
    return exists(
        select(1).where(
            Team.uuid == team_uuid_col, Team.delete_at.is_(None), Team.type == "gov", Team.status == "active"
        )
    )


def _to_uuid_str(val: Any) -> str | None:
    """Normalize a UUID or string value to a clean string representation."""
    if val is None:
        return None
    return str(val)


class NotificationRecipientResolver:
    """Resolves recipient user UUIDs based on RBAC v1, team membership, and domain context."""

    @staticmethod
    async def resolve_own(user_uuid: str | _uuid.UUID | None) -> list[str]:
        """Direct single-user recipient resolution."""
        uid_str = _to_uuid_str(user_uuid)
        return [uid_str] if uid_str else []

    @staticmethod
    async def resolve_team_admin(
        db: AsyncSession,
        team_uuid: str | _uuid.UUID,
    ) -> list[str]:
        """Resolve admins of a specific team (Team admins have Role.name == 'admin').

        Membership is the grant: a user belongs to a team by holding a team-kind role in it
        (ADR-072), so the team predicate sits on `user_role_assign`, not on `users` — the
        `users.team_uuid` column this used to read no longer exists. A user who admins two
        teams is resolved for each of them independently, which is the point of the feature.

        A soft-deleted team has no admins to tell, whatever still points at it — a zone, or a
        station, which then reads as unassigned (ADR-285 decision 8).
        """
        team_uid_str = _to_uuid_str(team_uuid)
        if not team_uid_str:
            return []

        stmt = (
            select(User.uuid)
            .join(UserRoleAssign, UserRoleAssign.user_uuid == User.uuid)
            .join(Role, Role.uuid == UserRoleAssign.role_uuid)
            .join(Team, Team.uuid == UserRoleAssign.team_uuid)
            .where(
                User.delete_at.is_(None),
                Team.delete_at.is_(None),
                UserRoleAssign.team_uuid == team_uid_str,
                Role.name == "admin",
            )
        )
        result = await db.execute(stmt)
        return [str(uid) for uid in result.scalars().all()]

    @staticmethod
    async def resolve_team(
        db: AsyncSession,
        team_uuid: str | _uuid.UUID,
    ) -> list[str]:
        """Resolve the active members of a live, active team.

        Membership is the grant (ADR-072). `distinct` because a user could hold more than one
        role in the same team over time; without it the same recipient would be dispatched to
        twice. A soft-deleted team has no members to tell, the same as `resolve_team_admin`: a
        station or zone still pointing at it reads as unassigned (ADR-285 decision 8), so
        reassigning it must not notify that team's former members. A suspended team
        (`status != 'active'`) is excluded too: it cannot be assigned work or act on it, so its
        members are not told about an assignment either.
        """
        team_uid_str = _to_uuid_str(team_uuid)
        if not team_uid_str:
            return []

        stmt = (
            select(User.uuid)
            .join(UserRoleAssign, UserRoleAssign.user_uuid == User.uuid)
            .join(Team, Team.uuid == UserRoleAssign.team_uuid)
            .where(
                User.delete_at.is_(None),
                Team.delete_at.is_(None),
                Team.status == "active",
                UserRoleAssign.team_uuid == team_uid_str,
            )
            .distinct()
        )
        result = await db.execute(stmt)
        return [str(uid) for uid in result.scalars().all()]

    @staticmethod
    async def resolve_gov_and_station_team(
        db: AsyncSession,
        station_uuid: str | _uuid.UUID | None = None,
    ) -> list[str]:
        """Resolve all Gov staff plus every member of the team the station is assigned to (ADR-285).

        Stations left the zone model (ADR-285): which team runs a station is its `team_uuid`,
        not whose team zone its point falls in, so the zone's team is not told. The station's
        team is resolved through `resolve_team`, so its whole active backoffice roster is told,
        matching station assignment — not admins alone. An unassigned station, or one whose team
        was deleted, notifies Gov only.
        """
        recipients: set[str] = set()

        # 1. 查詢所有 Gov 團隊成員 (Team.type == 'gov')
        gov_stmt = (
            select(User.uuid)
            .join(UserRoleAssign, UserRoleAssign.user_uuid == User.uuid)
            .join(Team, Team.uuid == UserRoleAssign.team_uuid)
            .where(
                User.delete_at.is_(None),
                Team.delete_at.is_(None),
                Team.type == "gov",
            )
            .distinct()
        )
        gov_res = await db.execute(gov_stmt)
        recipients.update(str(uid) for uid in gov_res.scalars().all())

        # 2. 若指定站點 UUID，找出該站點被指派 team 的全體在籍成員，走 resolve_team
        #    （已排除軟刪團隊與已刪使用者，與站點指派通知一致，ADR-285）
        station_uid_str = _to_uuid_str(station_uuid)
        if station_uid_str:
            team_uuid_stmt = select(Station.team_uuid).where(
                Station.uuid == station_uid_str,
                Station.delete_at.is_(None),
            )
            station_team_uuid = (await db.execute(team_uuid_stmt)).scalar_one_or_none()
            if station_team_uuid:
                recipients.update(await NotificationRecipientResolver.resolve_team(db, station_team_uuid))

        return list(recipients)

    @staticmethod
    async def resolve_permission(
        db: AsyncSession,
        capability_key: str,
        station_uuid: str | _uuid.UUID | None = None,
    ) -> list[str]:
        """Resolve users holding a given capability key via role assignment or direct user grant.

        With `station_uuid`, only grants that reach that station count: an `all` grant, or a
        `team` grant for the live team the station is assigned to, or for any gov team when the
        capability is gov-widened (ADR-285).
        """
        role_granted = RolePermissionAssign.scope.is_not(None) & (RolePermissionAssign.scope != "none")
        user_granted = UserPermissionAssign.scope.is_not(None) & (UserPermissionAssign.scope != "none")
        station_uid_str = _to_uuid_str(station_uuid)
        if station_uid_str:
            gov_widened = capability_key in {p.value for p in GOV_TEAM_WIDENED_PERMS}
            role_granted = (RolePermissionAssign.scope == "all") | (
                (RolePermissionAssign.scope == "team")
                & _team_reaches_station(UserRoleAssign.team_uuid, station_uid_str, gov_widened)
            )
            user_granted = (UserPermissionAssign.scope == "all") | (
                (UserPermissionAssign.scope == "team")
                & _team_reaches_station(UserPermissionAssign.team_uuid, station_uid_str, gov_widened)
            )
        if capability_key in {p.value for p in GOV_MEMBER_ONLY_PERMS}:
            # As resolve_scope: the team role `member` holds these for a live, active gov team only,
            # so an NGO member who could not act on the station is not told about it either.
            role_granted = role_granted & (
                (Role.name != TEAM_MEMBER_ROLE_NAME) | _active_gov_team(UserRoleAssign.team_uuid)
            )
        stmt = (
            select(User.uuid)
            .outerjoin(UserRoleAssign, UserRoleAssign.user_uuid == User.uuid)
            .outerjoin(Role, Role.uuid == UserRoleAssign.role_uuid)
            .outerjoin(
                RolePermissionAssign,
                RolePermissionAssign.role_uuid == UserRoleAssign.role_uuid,
            )
            .outerjoin(
                UserPermissionAssign,
                UserPermissionAssign.user_uuid == User.uuid,
            )
            .join(
                Permission,
                (Permission.uuid == RolePermissionAssign.permission_uuid)
                | (Permission.uuid == UserPermissionAssign.permission_uuid),
            )
            .where(
                User.delete_at.is_(None),
                Permission.key == capability_key,
                # Tie each scope to the grant that matched the key, not to any grant the user holds.
                ((Permission.uuid == RolePermissionAssign.permission_uuid) & role_granted)
                | ((Permission.uuid == UserPermissionAssign.permission_uuid) & user_granted),
            )
            .distinct()
        )
        result = await db.execute(stmt)
        return [str(uid) for uid in result.scalars().all()]

    @staticmethod
    async def resolve_all_active(db: AsyncSession) -> list[str]:
        """Resolve all active (non-deleted) users in the platform."""
        stmt = select(User.uuid).where(User.delete_at.is_(None))
        result = await db.execute(stmt)
        return [str(uid) for uid in result.scalars().all()]
