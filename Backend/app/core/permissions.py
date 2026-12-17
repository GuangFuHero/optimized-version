"""Capability-key catalog (ADR-012).

Single source of truth for permission keys — seed data and every RBAC check must use
these constants, never a raw string (Spec/008-rbac-authorization/decisions.md §3).

Naming: `<capability>.<action>`, derived from the Dashboard v1.0 spec's 11-module ×
Operation-Code matrix. Only modules that exist (or are the next thing being built) get a
key here — FILTER/REFRESH/RESET are frontend-only UI state, not permissions.
"""

from enum import StrEnum


class Perm(StrEnum):
    """A capability key. Every RBAC check (checkpoint 1) is keyed on one of these."""

    # The BI dashboard and its analytics API. Each chart still needs the source module's view
    # capability and only counts the rows that scope reaches.
    ANALYTICS_VIEW = "analytics.view"

    # Ticket (PII split from the ticket itself: view != view_pii)
    TICKET_VIEW = "ticket.view"
    TICKET_VIEW_PII = "ticket.view_pii"
    # ADR-281: everything that places the reporter or tells their story in their own words —
    # the exact point, the street address, the free text, the photos, the review notes, who
    # filed it. Not a reuse of ticket.view (public, ADR-027) nor of ticket.view_pii (contact
    # details and triage answers — who to call, not where): the seed grants this one to every
    # role at `all`, so today it reads "signed in", but it stays a scope an admin can narrow at
    # runtime. Without it the point comes back as the centre of an H3 cell (app/db/h3.py).
    TICKET_VIEW_DETAIL = "ticket.view_detail"
    # Feature 016 (ADR-127): the change timeline is its own capability, not a reuse of
    # audit.view — that key is auditor-only, while the requirement is that a requester can
    # follow their own ticket. Not a reuse of ticket.view either: that one is in
    # PUBLIC_PERMS, so sharing it would put staff names and review timings in front of
    # anonymous visitors. Scoped as view_pii was before ADR-286 widened it to everyone signed
    # in: the timeline names people, and it also gates who claimed a need and whom to call.
    TICKET_VIEW_HISTORY = "ticket.view_history"
    TICKET_ADD = "ticket.add"
    TICKET_EDIT = "ticket.edit"
    TICKET_DELETE = "ticket.delete"
    TICKET_ASSIGN = "ticket.assign"
    # The data check on a ticket: giving the verdict, and reading its note and history. The
    # status itself is public, so the site can leave out tickets marked as having issues.
    TICKET_AUDIT = "ticket.audit"
    TICKET_EXPORT = "ticket.export"  # registered since RBAC v1; first enforced by feature 015
    TICKET_IMPORT = "ticket.import"  # see the bulk note under Resource Station below

    # Resource Station
    STATION_VIEW = "station.view"
    STATION_VIEW_PII = "station.view_pii"
    # Feature 016 (ADR-127/128): same reasoning as ticket.view_history, and deliberately the
    # same scope tiering — a station's timeline names the people who edited it.
    STATION_VIEW_HISTORY = "station.view_history"
    STATION_ADD = "station.add"
    STATION_EDIT = "station.edit"
    STATION_DELETE = "station.delete"
    STATION_REVIEW = "station.review"
    # ADR-285: hand a station to the one team that runs it (or take it back). Gov-only, like
    # work_zone.assign — see GOV_TEAM_ONLY_PERMS.
    STATION_ASSIGN = "station.assign"
    # Undoing an applied suggestion merge is its own capability because team admins also hold
    # station.review, and revoke is meant for platform-wide reviewers only.
    STATION_REVOKE = "station.revoke"
    # Open crowd-sourcing: attach a property or submit a rating to ANY station (no ownership
    # check — deliberately capability-only, not scoped like station.edit=own). See station.py.
    STATION_CONTRIBUTE = "station.contribute"
    # Bulk export/import (feature 015, ADR-110). Import is deliberately NOT a reuse of
    # add/edit: one file can rewrite hundreds of rows, so the batch capability is separable
    # from the single-row one. It is not a replacement either — every imported row still
    # runs the *.add / *.edit checkpoints it would have run had it been typed in by hand,
    # so import alone is a dead grant (asserted in tests/test_bulk_permissions.py).
    STATION_EXPORT = "station.export"
    STATION_IMPORT = "station.import"

    # Reading the public map overlay (hazardous zones and public areas). Drawing areas of any
    # kind needs the work_zone.* capabilities below.
    MAP_VIEW = "map.view"

    # AI Duplicate Review (Spec 025): `view` reads the pair cards and their events, `review`
    # confirms or rejects a card and undoes one's own verdict, `revoke` undoes anyone's (ADR-342).
    # They govern the dedup records only; the engine in app/dedup_engine/ never checks them.
    AI_DUP_VIEW = "ai_duplicate.view"
    AI_DUP_REVIEW = "ai_duplicate.review"
    AI_DUP_REVOKE = "ai_duplicate.revoke"

    # User Management
    USER_VIEW = "user.view"
    USER_ADD = "user.add"
    USER_EDIT = "user.edit"
    USER_DELETE = "user.delete"

    # Role requests (feature 019): a citizen asks to become back-office staff and a super admin
    # decides. `add` belongs to the citizen alone — anyone already holding a back-office identity
    # is turned away by the service, so no other role carries it (the ADR-097 baseline test
    # lists it as an exception). Its own key rather than a reuse of rbac.assign: rbac.* is
    # super_admin-only governance that can never be delegated (ADR-061), while deciding
    # applications is a job a super admin may want to hand to someone at runtime.
    ROLE_REQUEST_ADD = "role_request.add"
    ROLE_REQUEST_REVIEW = "role_request.review"

    # Team Management
    TEAM_VIEW = "team.view"
    TEAM_EDIT = "team.edit"
    TEAM_MEMBER_MANAGE = "team.member.manage"
    # Spec/026: read a team's member list. Its own key, apart from team.view (the team itself)
    # and user.view (every account), so the member list can be granted on its own.
    TEAM_MEMBER_VIEW = "team.member.view"

    # Work Zone (gov-drawn disaster response boundaries — ADR-021, Phase 4/T119)
    ZONE_VIEW = "work_zone.view"
    ZONE_ADD = "work_zone.add"
    ZONE_EDIT = "work_zone.edit"
    ZONE_ASSIGN = "work_zone.assign"
    ZONE_DELETE = "work_zone.delete"

    # Dynamic Fields (station/task property config)
    FIELD_VIEW = "dynamic_field.view"
    FIELD_ADD = "dynamic_field.add"
    FIELD_EDIT = "dynamic_field.edit"
    FIELD_DELETE = "dynamic_field.delete"

    # Project Settings (the deployment's disaster name / types — feature 013, ADR-090)
    # Its own capability rather than a reuse of dynamic_field.edit: changing the disaster
    # types flips the visibility of a whole batch of fields at once, which is a much heavier
    # act than editing one field's definition.
    PROJECT_VIEW = "project.view"
    PROJECT_EDIT = "project.edit"

    # Emergency Announcement
    ANN_VIEW = "announcement.view"
    # Reads announcements placed on the admin page. Kept apart from announcement.view, a public
    # capability, so staff notices stay away from self-registered accounts.
    ANN_VIEW_ADMIN = "announcement.view_admin"
    ANN_PUBLISH = "announcement.publish"
    ANN_EDIT = "announcement.edit"
    ANN_DELETE = "announcement.delete"

    # Pre-Departure Notice (行前通知) — briefing templates + generated briefings.
    # PREDEP_DELETE was added when the feature landed; the other three predate it as
    # ahead-of-feature placeholders (ADR-026 era). Shape mirrors ANN_* deliberately: both
    # are admin-authored content with a public read.
    PREDEP_VIEW = "pre_departure.view"
    PREDEP_PUBLISH = "pre_departure.publish"
    PREDEP_EDIT = "pre_departure.edit"
    PREDEP_DELETE = "pre_departure.delete"

    # Audit Log
    AUDIT_VIEW = "audit.view"
    # Spec/026 ADR-358: a team admin reads the changes made to their own team. Its own key rather
    # than `audit.view` at `team`: every audit.view holder already reads all data and all PII,
    # which ADR-130's RAW tier rests on, and a team admin does not.
    TEAM_AUDIT_VIEW = "team.audit.view"
    # ADR-414: downloading the whole log as CSV. Super admins only; reading it (audit.view) is not
    # enough, so the data auditor reads the log on screen but does not carry it away in bulk.
    AUDIT_EXPORT = "audit.export"

    # RBAC self-management (Super Admin only)
    RBAC_VIEW = "rbac.view"
    RBAC_ASSIGN = "rbac.assign"
    RBAC_EDIT = "rbac.edit"


# ADR-025/027: read-only capabilities the whole world holds — `check_permission` resolves
# these to Scope.ALL for every caller, authenticated or not, because the map, shelter list,
# help-request board and 公告/行前通知 are all readable without an account. `ticket.view_pii`
# is deliberately absent: PII always needs a real actor and is redacted per-field (ADR-029).
# So is `ticket.view_detail`: withholding it from the anonymous caller is its whole point
# (ADR-281).
PUBLIC_PERMS = frozenset(
    {Perm.MAP_VIEW, Perm.ANN_VIEW, Perm.STATION_VIEW, Perm.TICKET_VIEW, Perm.PREDEP_VIEW}
)

# Capabilities a team-kind holder can only use when their team is gov-type (platform holders are
# unaffected); listed so the capability catalog shows the team.type condition the services enforce.
GOV_TEAM_ONLY_PERMS = frozenset(
    {Perm.ZONE_ADD, Perm.ZONE_EDIT, Perm.ZONE_ASSIGN, Perm.ZONE_DELETE, Perm.STATION_ASSIGN}
)

# ADR-285: capabilities whose `team` scope widens to `all` when the actor acts for a gov team —
# gov manages every station, whichever team it is assigned to and unassigned ones too, while an
# ngo's `team` scope stays its own stations. Applied in `resolve_scope` (checkpoint 1). Like
# GOV_TEAM_ONLY_PERMS it is a team.type condition the role×capability matrix can't express.
GOV_TEAM_WIDENED_PERMS = frozenset(
    {
        Perm.STATION_VIEW_PII,
        Perm.STATION_VIEW_HISTORY,
        Perm.STATION_EDIT,
        Perm.STATION_DELETE,
        Perm.STATION_REVIEW,
        Perm.STATION_EXPORT,
    }
)

# Capabilities whose `zone` scope widens to `all` when the actor acts for a gov team. Zones are
# drawn by gov and assigned to NGO teams only, so a gov team never holds one and its `zone` scope
# would reach no ticket: gov works every ticket instead (Carol, 2026-11-01; BE-RBAC-3 B3). Only
# grants that are `zone` widen, so a member's `own` delete and assign stay `own`. `ticket.audit`
# is left out: the content check was cancelled on 2026-11-01. Applied in `resolve_scope`.
GOV_TEAM_ZONE_WIDENED_PERMS = frozenset(
    {
        Perm.TICKET_VIEW_HISTORY,
        Perm.TICKET_EDIT,
        Perm.TICKET_DELETE,
        Perm.TICKET_ASSIGN,
        Perm.TICKET_EXPORT,
    }
)

# Capabilities the team role `member` holds for gov teams only. Gov and NGO members share one role
# (ADR-049), and gov members work as gov admins do: import, export, the station review queue,
# 互助地圖 and 開啟空間 (Carol, 2026-11-01 to 2026-11-03; BE-RBAC-3 B3). An NGO member's role grant
# of these resolves to `none`; a direct grant someone gave them at /admin/rbac still counts
# (ADR-073). Unlike GOV_TEAM_ONLY_PERMS this is fenced by role as well as team type:
# an NGO admin keeps import, export, station review and `work_zone.view`. Applied in `resolve_scope`,
# so every check, the capability list and the notification resolver see the same answer.
GOV_MEMBER_ONLY_PERMS = frozenset(
    {
        Perm.TICKET_EXPORT,
        Perm.TICKET_IMPORT,
        Perm.STATION_EXPORT,
        Perm.STATION_IMPORT,
        Perm.STATION_REVIEW,
        Perm.ZONE_VIEW,
        Perm.ZONE_ADD,
        Perm.ZONE_EDIT,
        Perm.ZONE_ASSIGN,
        Perm.ZONE_DELETE,
    }
)

# Capabilities a team role (admin or member) holds for gov teams only: publishing and closing the emergency
# announcements and the volunteer briefing (Carol, 2026-12-10; BE-043). The team roles get the grants in a
# second phase, after this fence is deployed (ADR-473). Deleting stays super_admin's (Carol, 2026-12-17).
# Unlike GOV_MEMBER_ONLY_PERMS this is fenced by team type alone, so an NGO admin is turned away as an NGO
# member is. Like it, the fence is on the role's grant: a direct grant someone gave the NGO identity at
# /admin/rbac still counts (ADR-073, ADR-468). Applied in `resolve_scope`.
GOV_TEAM_ROLE_ONLY_PERMS = frozenset({Perm.ANN_PUBLISH, Perm.ANN_EDIT, Perm.PREDEP_PUBLISH, Perm.PREDEP_EDIT})

# The team role the member fence above applies to, seeded in scripts/seed_rbac.py.
TEAM_MEMBER_ROLE_NAME = "member"
