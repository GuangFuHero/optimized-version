// SPDX-License-Identifier: GPL-3.0-only
export {
  AuthField,
  AuthFooterLinks,
  AuthFormError,
  authHref,
  AuthIdentityToggle,
  AuthPasswordField,
  AuthReturnHint,
  AuthShell,
  LoginForm,
  RegisterForm,
  newPasswordFieldProblems,
  newPasswordProblem,
  newPasswordText,
  normalizeIdentityValue,
  normalizePassword,
  signedInMessage,
  validateIdentityValue,
} from './auth/login';
export type { AuthIdentityType } from './auth/login';
export { ForgotPasswordFormClient } from './auth/login/forgot-password-form.client';
export { LoginFormClient } from './auth/login/login-form.client';
export { RegisterFormClient } from './auth/login/register-form.client';
export { ResetPasswordFormClient } from './auth/login/reset-password-form.client';
export { AccountSecurityClient } from './auth/session/account-security.client';
export { AccountSecurityInBrowser } from './auth/session/account-security-in-browser.client';
export { PortalSiteShell } from './auth/session/site-shell.client';
export { SiteAnnouncementBanner } from './announcement';
export { ROLE_DISPLAY_NAMES } from './constants/roles';

export { ApplicationProviders, SiteProviders } from './providers';

export {
  ADMIN_ROUTE_PARSERS,
  adminHref,
  createSiteHref,
  parseSiteRouteState,
  SITE_BASE_LAYERS,
  SITE_DATA_TYPE_LABELS,
  SITE_DATA_TYPES,
  SITE_FALLBACK_DATA_TYPE,
  SITE_MODULES,
  SITE_SUB_DATA_TYPE_OPTIONS,
  useSiteRouteState,
} from './route';
export type {
  AdminRoute,
  AdminRouteParams,
  SiteModule,
  SiteQuerySource,
  SiteRouteController,
  SiteRouteState,
  SiteSubDataTypeOption,
} from './route';
export {
  ACCOUNT_SECURITY_SIGN_IN_HREF,
  ADMIN_PATHS,
  BACK_OFFICE_SIGN_IN_HREF,
  SITE_PATHS,
  withQuery,
  type PageHref,
  type SiteHref,
} from './route/paths';
export { loadPage } from './route/navigate';

export { SiteListView } from './list';

export { BuildingDrawer } from './building';

export { CreditsPage } from './credits/credits-page';
export { CREDITS_WORDING } from './credits/credits-wording';

export {
  Map,
  preloadRescueMapCanvas,
  preloadVectorMapCanvas,
  readRescueMapMarkers,
} from './map';
export { hasRescueMapDetailItem, isLocationCellId } from './map/location-cells';
export {
  AREA_KIND_LABELS,
  AREA_KIND_ORDER,
  AREA_LABEL_NAME_MAX,
  type RescueMapAreaKind,
} from './map/areas';
export { PUBLIC_ZONE_COLORS } from './map/constants';
export type {
  RescueMapClosureArea,
  RescueMapDraftArea,
  RescueMapEditArea,
  RescueMapArea,
  RescueMapAreaTeam,
  RescueMapPublicZone,
  RescueMapBaseLayer,
  RescueMapControllerValue,
  RescueMapDataType,
  RescueMapDraftPoint,
  RescueMapGoneTicket,
  RescueMapMarkerItem,
  RescueMapOverlayLayer,
  RescueMapRouteState,
} from './map/types';

export {
  activeFilterCount,
  ADMIN_MAP_PRIORITIES,
  ADMIN_MAP_STATION_TYPES,
  ADMIN_MAP_ASSIGNMENTS,
  ADMIN_MAP_STATUSES,
  areaErrorMessage,
  knownAreaErrorMessage,
  boundaryChange,
  boundsOfArea,
  countInsideArea,
  editableOutline,
  DEFAULT_ADMIN_MAP_FILTERS,
  filterMarkers,
  isFiltering,
  toggleExclusive,
  toggleValue,
  type AdminMapFilters,
  isInArea,
  isInView,
  polygonAreaKm2,
  polygonSelfIntersects,
  toGeoJsonPolygon,
  holdRequest,
  EMPTY_AREA_FORM,
  createAdminAreaEditorStore,
  useAdminAreaEditor,
  type AreaFormValues,
  type DrawEditor,
  AdminAreaChangesProvider,
  type AreaChanges,
  useAdminAreaChanges,
  showAreaError,
  AREA_TEAM_LOAD_ERROR,
  UNDO_MS,
  useAdminMapAreas,
  ADMIN_MAP_LIVE_QUERY_LIMIT,
  AdminMapPinPanel,
  toAdminMapPin,
  useAdminMapLiveMarkers,
  viewOfArea,
  type AdminMapAreas,
  type AreaContents,
  type BoundaryChange,
} from './map/admin';
export { useMarkerDetail } from './map/hooks/use-marker-detail';
export { createMapViewportStore } from './map/viewport-store';
export { dedupeMarkersById } from './map/markers';

export {
  floorHelpForOpenBuilding,
  MapCellsNotice,
  pinnedBesideBuildings,
  readLinkedSelection,
  requestHelpOnBuildingFloor,
  SiteMapControls,
  SiteMapRouteProvider,
  useCellMembersLoader,
  useCreatedTicketMarker,
  useLinkedTicket,
  useLinkedSelection,
  type LinkedSelectionOptions,
  useSiteMapLiveData,
  usePaginatedRescueMapMarkers,
  useSiteMapBuildings,
  useSiteMapRouteState,
  useSiteMapViewportState,
  useSiteMapViewportStore,
} from './map/site';

export {
  createPointShareTarget,
  createQrDataUrl,
  createQrSvg,
  copyPointShareUrl,
  downloadQrSvg,
  createPointShareLinks,
  lineMessageHref,
  openPointShareLink,
  openShareTab,
  PointShareDrawer,
  resolvePointShareTargetFromRoute,
  resolvePointShareTargetFromState,
  SITE_LIST_METADATA,
  SITE_OPEN_GRAPH,
  SITE_SHARE_CARD,
  syncDocumentMetadata,
} from './point-share';
export type {
  PointShareChannel,
  PointShareLink,
  PointShareTarget,
  ShareHref,
} from './point-share';

export { AnnouncementPage } from './admin/announcement';
export { DashboardPage } from './admin/dashboard';
export { DedupReviewPage } from './admin/dedup';
export { SettingsPage } from './admin/settings/settings-page';
export { BackOfficePlaceholder } from './role-request';
export { useRoleRequestTeams } from './role-request/use-role-request-teams';
export {
  AdminErrorPage,
  AdminPlaceholderPage,
  AdminShell,
  NoBackOfficeAccess,
} from './shell';
export type { AdminShellProps } from './shell';

// The browser's half of the session-expiry handling; the pure half is `@rescue-frontend/modules/session`.
export {
  endExpiredSession,
  isSigningOutHere,
  markSigningOutHere,
  sessionExpiryFetch,
  sessionStorageOrNull,
} from './session/end-expired-session';
export { SessionExpiredNotice } from './session/session-expired-notice';
export { AuthSessionProvider, useAuthSession } from './session/auth-session';
export { BriefingsPage } from './briefing/admin/briefings-page';

export {
  SiteActionDrawer,
  SiteNotFound,
  SiteShell,
  SiteTextScale,
  type SiteActionDrawerProps,
} from './shell/site';

export { StationDetailDrawer, StationManagementPage } from './station';

export {
  TicketBoardPage,
  TicketCreateSheet,
  TicketDetailDrawer,
  createTaskMatchTicketDetailOverrides,
  toCreatedTicketMarker,
} from './ticket';
export * from './ticket/admin/space';
export { NeedClaimProvider } from './ticket/needs';
export type { ReloadedTicket } from './ticket/needs';
export {
  clearAllHelpRequestDrafts,
  MapRequestHelpBar,
  PlaceHereAction,
} from './ticket/help-request';
