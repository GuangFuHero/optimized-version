"""Script to seed initial RBAC v1 permissions, roles, and role-permission grants.

ADR-026 drop-and-replace: platform roles (kind="platform", one per account, ADR-019) and
team roles (kind="team", assigned per-team on the grant row itself). Scope values follow
app/core/rbac_scopes.py:Scope (none/own/team/gov/ngo/zone/all).

Feature 010: a grant row carries its own team (`user_role_assign.team_uuid`) and exactly one
identity is active per request, platform roles included. Every switchable, actionable role
must therefore stand on its own — see ADR-097 and the station.contribute grants below.

Every Perm is registered as a Permission row. The AI duplicate review capabilities
(ai_duplicate.*) go to super_admin and data_auditor only (Spec 025, ADR-337/342); an existing
database gets them from migration 1649d30b0122, since this seed never overwrites a grant.
"""

import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.permissions import Perm
from app.models.rbac import Permission, Role, RolePermissionAssign

# 資料庫連線配置
engine = create_async_engine(settings.SQLALCHEMY_DATABASE_URL, echo=True)
AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

# scope 值: "none" | "own" | "team" | "zone" | "all"  (ADR-049 乙:gov/ngo scope 已退場)
#
# 角色 = 功能軸 × 組織軸(ADR-049):組織(gov/ngo)看 team.type,不進角色名。
# 通報單授權看座標是否落在該 team 被指派的責任區(TeamZone)內;站點則看指派給哪個 team(ADR-285)。
ROLES_DATA = [
    {
        # Default platform role every registered account gets (app/services/auth_account.py).
        # A plain citizen: sees everything (view is public), can create, but only touches
        # what they themselves created (own).
        "name": "user",
        "kind": "platform",
        "permissions": {
            Perm.MAP_VIEW: "all",
            Perm.STATION_VIEW: "all",
            Perm.STATION_VIEW_PII: "own",  # only your own station's contact info; others masked
            Perm.STATION_ADD: "all",  # ADR-049: anyone (incl. citizens) can register a station
            Perm.STATION_CONTRIBUTE: "all",  # open crowd-sourcing: property/rating on any station
            Perm.STATION_EDIT: "own",
            Perm.STATION_DELETE: "own",
            Perm.TICKET_VIEW: "all",  # help-request board is public (ADR-027)
            # ADR-286: the two triage answers to anyone signed in. The contact details also take
            # view_history or a claim on one of the ticket's needs, which the code asks for:
            # volunteers could not reach the person they were going to help.
            Perm.TICKET_VIEW_PII: "all",
            # ADR-281: signing in is what unlocks the exact point, the address and the free
            # text — the team's rule since 2026-07 (訪客看區域、登入看精確). `all` rather than
            # hard-coded "logged in" so it can be narrowed here or at /admin/rbac, e.g. to
            # `own` once the volunteer flow can hand out detail on sign-up instead.
            Perm.TICKET_VIEW_DETAIL: "all",
            # `own` lets a requester follow their own ticket on the public site, including who is
            # coming to help and, beside a claim, whom to call, without exposing anyone else's.
            Perm.TICKET_VIEW_HISTORY: "own",
            Perm.STATION_VIEW_HISTORY: "own",
            Perm.TICKET_ADD: "all",
            Perm.TICKET_EDIT: "own",
            Perm.TICKET_DELETE: "own",
            Perm.TICKET_ASSIGN: "own",  # volunteer self-signup (see app/services/ticket.py)
            # Feature 019: the 申請成為後台人員 entry exists for this account only.
            Perm.ROLE_REQUEST_ADD: "all",
        },
    },
    {
        # Oversight: sees all data incl. PII and the audit trail, and makes no edits of its own.
        # The one write it holds is reviewing crowd-sourced station suggestions, and undoing that review.
        "name": "data_auditor",
        "kind": "platform",
        "permissions": {
            Perm.MAP_VIEW: "all",
            Perm.STATION_VIEW: "all",
            Perm.STATION_VIEW_PII: "all",
            Perm.TICKET_VIEW: "all",
            Perm.TICKET_VIEW_PII: "all",
            Perm.TICKET_VIEW_DETAIL: "all",
            Perm.USER_VIEW: "all",
            Perm.AUDIT_VIEW: "all",
            # Every staff role reads admin-page announcements; the self-registered `user` doesn't.
            Perm.ANN_VIEW_ADMIN: "all",
            # ADR-324: every back-office page's shell shows the disaster it is responding to.
            Perm.PROJECT_VIEW: "all",
            Perm.ANALYTICS_VIEW: "all",
            # ADR-130: audit.view is no longer the ticket into the timeline (that is
            # *.view_history), but it still unlocks its top two tiers — the review columns
            # and the raw audit payload.
            Perm.TICKET_VIEW_HISTORY: "all",
            Perm.STATION_VIEW_HISTORY: "all",
            # No export and no import (ADR-460, Carol 2026-11-03): the auditor checks data on the
            # admin pages and takes none of it away in bulk. Its only writes are reviews and audits:
            # deciding and undoing station suggestions (ADR-300), and the verdict on tickets.
            # A reversal of the read-only auditor (ADR-300): a merge can only write a field
            # someone suggested, and every merge records its before values so it can be undone.
            Perm.STATION_REVIEW: "all",
            Perm.STATION_REVOKE: "all",
            # A data auditor checks every ticket, giving the verdict and its note, without the
            # ticket.edit that would let them rewrite what was filed.
            Perm.TICKET_AUDIT: "all",
            # ADR-337: the auditor works the AI 重複審核 queue. Undoing another reviewer's verdict
            # takes ai_duplicate.revoke, which stays with super_admin (ADR-342).
            Perm.AI_DUP_VIEW: "all",
            Perm.AI_DUP_REVIEW: "all",
        },
    },
    {
        "name": "super_admin",
        "kind": "platform",
        "permissions": dict.fromkeys(
            [
                Perm.MAP_VIEW,
                Perm.STATION_VIEW,
                Perm.STATION_VIEW_PII,
                Perm.STATION_VIEW_HISTORY,
                Perm.STATION_ADD,
                Perm.STATION_CONTRIBUTE,
                Perm.STATION_EDIT,
                Perm.STATION_DELETE,
                Perm.STATION_REVIEW,
                Perm.STATION_ASSIGN,
                Perm.STATION_REVOKE,
                Perm.TICKET_VIEW,
                Perm.TICKET_VIEW_PII,
                Perm.TICKET_VIEW_DETAIL,
                Perm.TICKET_VIEW_HISTORY,
                Perm.TICKET_ADD,
                Perm.TICKET_EDIT,
                Perm.TICKET_DELETE,
                Perm.TICKET_ASSIGN,
                Perm.TICKET_AUDIT,
                Perm.FIELD_VIEW,
                Perm.FIELD_ADD,
                Perm.FIELD_EDIT,
                Perm.FIELD_DELETE,
                Perm.ANN_VIEW,
                Perm.ANN_VIEW_ADMIN,
                Perm.ANN_PUBLISH,
                Perm.ANN_EDIT,
                Perm.ANN_DELETE,
                Perm.PREDEP_VIEW,
                Perm.PREDEP_PUBLISH,
                Perm.PREDEP_EDIT,
                Perm.PREDEP_DELETE,
                Perm.USER_VIEW,
                Perm.USER_ADD,
                Perm.USER_EDIT,
                Perm.USER_DELETE,
                Perm.RBAC_VIEW,
                Perm.RBAC_ASSIGN,
                Perm.RBAC_EDIT,
                Perm.AUDIT_VIEW,
                Perm.TEAM_AUDIT_VIEW,
                Perm.AUDIT_EXPORT,
                Perm.ROLE_REQUEST_REVIEW,
                Perm.TEAM_VIEW,
                Perm.TEAM_EDIT,
                Perm.TEAM_MEMBER_MANAGE,
                Perm.TEAM_MEMBER_VIEW,
                Perm.ZONE_VIEW,
                Perm.ZONE_ADD,
                Perm.ZONE_EDIT,
                Perm.ZONE_ASSIGN,
                Perm.ZONE_DELETE,
                Perm.PROJECT_VIEW,
                Perm.PROJECT_EDIT,
                Perm.STATION_EXPORT,
                Perm.STATION_IMPORT,
                Perm.TICKET_EXPORT,
                Perm.TICKET_IMPORT,
                Perm.AI_DUP_VIEW,
                Perm.AI_DUP_REVIEW,
                Perm.AI_DUP_REVOKE,
                Perm.ANALYTICS_VIEW,
            ],
            "all",
        ),
    },
    # --- Team-kind roles: ticket access is `zone` (tickets inside the team's TeamZones) and
    # station access is `team`; drawing areas and assigning stations work only for gov teams.
    {
        # Team coordinator: full operations on the team's tickets (zone) and stations (team)
        # + team-member management + zone drawing/assignment + station assignment (gov).
        "name": "admin",
        "kind": "team",
        "permissions": {
            Perm.MAP_VIEW: "all",
            Perm.STATION_VIEW: "all",
            Perm.STATION_VIEW_PII: "team",
            Perm.STATION_ADD: "all",
            # ADR-097: switchable identities must be self-sufficient. Team roles used to
            # borrow this from the platform `user` role, which identity switching no longer
            # keeps active — without it a field worker acting as their team would lose the
            # one capability the role exists to exercise.
            Perm.STATION_CONTRIBUTE: "all",
            Perm.STATION_EDIT: "team",
            Perm.STATION_DELETE: "team",
            Perm.STATION_REVIEW: "team",
            Perm.STATION_ASSIGN: "all",  # ADR-285: gov-only at runtime (require_gov_team)
            Perm.TICKET_VIEW: "all",
            # ADR-286/ADR-281: `all`, like every signed-in account (see `user`) — a team
            # identity that saw less than the citizen one would lose it on switching (ADR-097).
            # Whom to call still takes view_history (`zone` below) or a claim, as for `user`.
            Perm.TICKET_VIEW_PII: "all",
            Perm.TICKET_VIEW_DETAIL: "all",
            # ADR-128: a ticket's timeline is `zone`, never `team` — tickets carry no team_uuid,
            # so in_scope()'s TEAM branch can never match one and `team` would be an
            # authorization that silently never holds. A station's is `team` (ADR-285): it
            # carries the team it is assigned to.
            Perm.TICKET_VIEW_HISTORY: "zone",
            Perm.STATION_VIEW_HISTORY: "team",
            Perm.TICKET_ADD: "all",
            Perm.TICKET_EDIT: "zone",
            Perm.TICKET_DELETE: "zone",
            Perm.TICKET_ASSIGN: "zone",
            Perm.TICKET_AUDIT: "zone",
            Perm.TEAM_VIEW: "team",
            # Spec/026 ADR-357: edit their own team's details. Creating a team needs `all`.
            Perm.TEAM_EDIT: "team",
            Perm.TEAM_MEMBER_MANAGE: "team",
            Perm.TEAM_MEMBER_VIEW: "team",  # Spec/026: their own team's member list
            Perm.TEAM_AUDIT_VIEW: "team",  # Spec/026 ADR-358: changes to their own team
            Perm.ANN_VIEW_ADMIN: "all",  # staff read admin-page announcements
            # BE-043 (ADR-467): gov teams publish and close announcements and edit and publish the
            # briefing. GOV_TEAM_ROLE_ONLY_PERMS, so an NGO admin's grant resolves to `none`. `all`:
            # neither has an owner or a team, and a gov team handles any announcement, a super
            # admin's included. No `.delete` (Carol, 2026-12-17): deleting stays super_admin's.
            Perm.ANN_PUBLISH: "all",
            Perm.ANN_EDIT: "all",
            Perm.PREDEP_PUBLISH: "all",
            Perm.PREDEP_EDIT: "all",
            Perm.PROJECT_VIEW: "all",  # ADR-324: every back-office page's shell shows the disaster
            Perm.ANALYTICS_VIEW: "all",
            Perm.ZONE_VIEW: "all",
            Perm.ZONE_ADD: "all",
            Perm.ZONE_EDIT: "all",
            Perm.ZONE_ASSIGN: "all",
            Perm.ZONE_DELETE: "all",
            # ADR-111: export is scoped so a team's file only ever contains its own share —
            # its zone's tickets, the stations assigned to it (ADR-285) — with no extra range
            # parameter on the endpoint. Import is "all" because the real per-row gate is the
            # station.edit/ticket.edit check each row runs anyway; a narrower scope here would
            # look meaningful and change nothing.
            Perm.STATION_EXPORT: "team",
            Perm.STATION_IMPORT: "all",
            Perm.TICKET_EXPORT: "zone",
            Perm.TICKET_IMPORT: "all",
        },
    },
    {
        # Team field worker: works the team's zone and stations, but no team management and no
        # zone drawing, and destructive/assign-others actions stay own-scoped. Station
        # assignment is the exception: a gov member may be a district commander handing out
        # stations (Carol, 2026-09-24; ADR-285 decision 4). NGO members hold it too and are
        # turned away by `require_gov_team`, as NGO admins are.
        "name": "member",
        "kind": "team",
        "permissions": {
            Perm.MAP_VIEW: "all",
            Perm.STATION_VIEW: "all",
            Perm.STATION_VIEW_PII: "team",
            Perm.STATION_ADD: "all",
            Perm.STATION_CONTRIBUTE: "all",  # ADR-097, see the admin role above
            Perm.STATION_EDIT: "team",
            Perm.STATION_DELETE: "own",
            Perm.STATION_ASSIGN: "all",  # ADR-285: gov-only at runtime (require_gov_team)
            Perm.TICKET_VIEW: "all",
            Perm.TICKET_VIEW_PII: "all",  # ADR-286, see the admin role above
            Perm.TICKET_VIEW_DETAIL: "all",  # ADR-281, see the admin role above
            # ADR-128: field workers need the timeline for the resources they actually work
            # — who took a task, who dropped it — tickets at `zone`, stations at `team`
            # (ADR-285). The ticket side is also who claimed a need (ADR-286).
            Perm.TICKET_VIEW_HISTORY: "zone",
            Perm.STATION_VIEW_HISTORY: "team",
            Perm.TICKET_ADD: "all",
            Perm.TICKET_EDIT: "zone",
            Perm.TICKET_DELETE: "own",
            Perm.TICKET_ASSIGN: "own",
            # Field workers audit the tickets in their zone, as admins do.
            Perm.TICKET_AUDIT: "zone",
            Perm.TEAM_VIEW: "team",
            Perm.TEAM_MEMBER_VIEW: "team",  # Spec/026: their own team's member list
            Perm.ANN_VIEW_ADMIN: "all",  # staff read admin-page announcements
            # BE-043 (ADR-467), as the admin role: gov members publish too; an NGO member's is `none`.
            Perm.ANN_PUBLISH: "all",
            Perm.ANN_EDIT: "all",
            Perm.PREDEP_PUBLISH: "all",
            Perm.PREDEP_EDIT: "all",
            Perm.PROJECT_VIEW: "all",  # ADR-324, see the admin role above
            Perm.ANALYTICS_VIEW: "all",
            # BE-RBAC-3 B3 (Carol, 2026-11-01 to 2026-11-03): a gov member works as a gov admin does
            # on import, export, the station review queue, 互助地圖 and 開啟空間. All of them are in
            # GOV_MEMBER_ONLY_PERMS, so an NGO member's grant of them resolves to `none`. Scopes as
            # the admin role's; a gov member's `zone` and `team` widen to `all`.
            Perm.TICKET_EXPORT: "zone",
            Perm.TICKET_IMPORT: "all",
            Perm.STATION_EXPORT: "team",
            Perm.STATION_IMPORT: "all",
            Perm.STATION_REVIEW: "team",
            Perm.ZONE_VIEW: "all",
            Perm.ZONE_ADD: "all",
            Perm.ZONE_EDIT: "all",
            Perm.ZONE_ASSIGN: "all",
            Perm.ZONE_DELETE: "all",
        },
    },
]


async def ensure_role_grant(db: AsyncSession, *, role: Role, permission: Permission, scope: str) -> bool:
    """Insert a role→permission grant only when it is missing (ADR-055 idempotent bootstrap).

    Never touches an existing grant: runtime edits made via /admin/rbac survive re-seeding.
    Returns True when a new grant was inserted, False when one already existed.
    """
    existing = (
        (
            await db.execute(
                select(RolePermissionAssign).where(
                    RolePermissionAssign.role_uuid == role.uuid,
                    RolePermissionAssign.permission_uuid == permission.uuid,
                )
            )
        )
        .scalars()
        .first()
    )
    if existing is not None:
        return False
    db.add(RolePermissionAssign(role_uuid=role.uuid, permission_uuid=permission.uuid, scope=scope))
    print(f"為角色 {role.name} 授予 {permission.key}")
    return True


async def seed():
    """Create or bootstrap all RBAC v1 permissions, roles, and role-permission grants."""
    async with AsyncSessionLocal() as db:
        print("開始資料初始化 (Seeding RBAC v1)...")

        # 1. Register every capability key in the catalog (idempotent).
        perm_by_key: dict[str, Permission] = {}
        for perm in Perm:
            result = await db.execute(select(Permission).where(Permission.key == perm.value))
            permission = result.scalars().first()
            if not permission:
                permission = Permission(key=perm.value)
                db.add(permission)
                await db.flush()
                print(f"建立權限: {permission.key}")
            perm_by_key[perm.value] = permission

        # 2. Create roles and upsert their permission grants.
        for role_info in ROLES_DATA:
            result = await db.execute(select(Role).where(Role.name == role_info["name"]))
            role = result.scalars().first()
            if not role:
                role = Role(name=role_info["name"], kind=role_info["kind"])
                db.add(role)
                await db.flush()
                print(f"建立角色: {role.name} ({role.kind})")

            for perm, scope in role_info["permissions"].items():
                permission = perm_by_key[perm.value]
                await ensure_role_grant(db, role=role, permission=permission, scope=scope)

            # No sync-delete of undeclared grants (ADR-064, reverting PR #24 [7]): with runtime
            # matrix editing (ADR-055/ADR-056), the seed is a pure additive bootstrap that never
            # disturbs a grant added or narrowed via /admin/rbac — a sync-delete here would wipe
            # those on the next re-seed, exactly what ADR-055 promises it won't. Narrowing a
            # role's grant is a runtime action now (DELETE /admin/rbac/roles/{uuid}/permissions/{cap}),
            # not a re-seed. The original reviewer retracted the [7] request on this same ground.

        await db.commit()
        print("RBAC v1 資料初始化完成！")


if __name__ == "__main__":
    asyncio.run(seed())
