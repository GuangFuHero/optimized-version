// SPDX-License-Identifier: GPL-3.0-only
'use client';

import {
  Box,
  Stack,
  Tab,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import { useForm, useStore } from '@tanstack/react-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Globe2, Lock, Megaphone } from 'lucide-react';
import { useQueryStates } from 'nuqs';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useEventCallback, useIsMounted } from 'usehooks-ts';

import {
  AnnouncementFilter,
  AnnouncementPlacement,
  AnnouncementStatus,
  announcementQuery,
  announcementsQuery,
  SILENT_ERROR_META,
  useCreateAnnouncement,
  useCurrentUser,
  useSetAnnouncementActive,
  type AdminAnnouncementsQuery,
  type CreateAnnouncementInput,
} from '@rescue-frontend/data-access/admin';
import {
  AnnouncementBanner,
  Badge,
  Button,
  Callout,
  designTokens,
  Dialog,
  EmptyState,
  SegmentedTabs,
  TextInput,
  Timeline,
  timelineTimeFormatter,
  type BadgeTone,
  type TimelineItem,
} from '@rescue-frontend/ui';

import { ADMIN_ROUTE_PARSERS } from '../../route/admin-routes';

const { color, focusRing, radius, typography } = designTokens;

const MAX_LENGTH = 50;

const TARGETS: Record<
  AnnouncementPlacement,
  {
    label: string;
    hint: string;
    audience: string;
    Icon: typeof Globe;
    tone: BadgeTone;
  }
> = {
  [AnnouncementPlacement.PublicPage]: {
    label: '前台',
    hint: '含未登入訪客',
    audience:
      '所有人都看得到，包含未登入的訪客。發出後無法收回已被看到的內容。',
    Icon: Globe,
    tone: 'warning',
  },
  [AnnouncementPlacement.AdminPage]: {
    label: '管理平台',
    hint: '僅管理平台使用者',
    audience: '所有管理平台使用者都看得到，包含其他單位與其他團隊。',
    Icon: Lock,
    tone: 'info',
  },
  [AnnouncementPlacement.All]: {
    label: '前台與管理平台',
    hint: '兩邊一起關',
    audience:
      '前台所有人（含未登入的訪客）與所有管理平台使用者都看得到。發出後無法收回已被看到的內容。',
    Icon: Globe2,
    tone: 'secondary',
  },
};

type Announcement = AdminAnnouncementsQuery['announcements'][number];
type AnnouncementView = {
  tab: 'live' | 'history';
  highlightedId?: string;
};

function announcementPlacement(placement: Announcement['placement']) {
  switch (placement) {
    case AnnouncementPlacement.PublicPage:
    case AnnouncementPlacement.All:
      return placement;
    default:
      return AnnouncementPlacement.AdminPage;
  }
}

const currentAnnouncements = announcementsQuery({
  filter: AnnouncementFilter.Active,
  placement: AnnouncementPlacement.All,
});
const announcementHistory = announcementsQuery({
  filter: AnnouncementFilter.All,
  placement: AnnouncementPlacement.All,
});

function AnnouncementLookup({
  id,
  canEdit,
  onResolve,
}: {
  id: string;
  canEdit: boolean;
  onResolve: (view: AnnouncementView | null) => void;
}) {
  const queryClient = useQueryClient();
  const [started, setStarted] = useState(false);
  useEffect(() => {
    void Promise.all(
      [currentAnnouncements, announcementHistory].map(({ queryKey }) =>
        queryClient.cancelQueries({ queryKey, exact: true }),
      ),
    ).then(() => setStarted(true));
  }, [queryClient]);

  const current = useQuery({
    ...currentAnnouncements,
    enabled: started,
    staleTime: 0,
  });
  const live = current.data?.announcements ?? [];
  const activeMatch = live.some(({ uuid }) => uuid === id);
  const checkHistory =
    canEdit &&
    started &&
    current.isFetchedAfterMount &&
    current.isSuccess &&
    !activeMatch;
  const history = useQuery({
    ...announcementHistory,
    enabled: checkHistory,
    staleTime: 0,
  });
  const { isFetchedAfterMount, isSuccess, isError, fetchStatus } = checkHistory
    ? history
    : current;
  const ready =
    started && isFetchedAfterMount && isSuccess && fetchStatus === 'idle';
  const historyMatch = history.data?.announcements.find(
    ({ uuid, publishedAt }) => uuid === id && publishedAt,
  );
  const { refetch: refreshLive } = current;
  const { refetch: refreshHistory } = history;
  const [recheckedHistory, setRecheckedHistory] = useState(false);
  const conflict = checkHistory && recheckedHistory && historyMatch?.active;

  useEffect(() => {
    if (!ready || conflict) return;
    if (activeMatch) {
      onResolve({ tab: 'live', highlightedId: id });
      return;
    }
    if (!checkHistory || !historyMatch) {
      onResolve(null);
      return;
    }
    if (!historyMatch.active) {
      onResolve({ tab: 'history', highlightedId: id });
      return;
    }

    let cancelled = false;
    void refreshLive({ cancelRefetch: false }).then((result) => {
      if (cancelled || !result.isSuccess || result.fetchStatus !== 'idle')
        return;
      if (result.data.announcements.some(({ uuid }) => uuid === id)) return;
      void refreshHistory();
      setRecheckedHistory(true);
    });
    return () => {
      cancelled = true;
    };
  }, [
    ready,
    conflict,
    activeMatch,
    checkHistory,
    historyMatch,
    id,
    refreshLive,
    refreshHistory,
    onResolve,
  ]);

  return (
    <>
      {(isError || conflict) && fetchStatus === 'idle' ? (
        <Callout tone="danger">
          {checkHistory
            ? '無法載入歷史紀錄，請重新整理頁面。'
            : '無法載入公告，請重新整理頁面。'}
        </Callout>
      ) : (
        <Box>載入公告中…</Box>
      )}
      {checkHistory ? (
        <LiveAnnouncements live={live} canEdit={canEdit} />
      ) : null}
    </>
  );
}

export function AnnouncementPage() {
  const [publishing, setPublishing] = useState(false);
  const [view, setView] = useState<AnnouncementView>({ tab: 'live' });
  const [{ announcement: linkedId }, setParams] = useQueryStates(
    ADMIN_ROUTE_PARSERS['/announcements'],
  );
  const { data: user, isPending: userPending } = useCurrentUser();
  const canEdit = user?.capabilities.includes('announcement.edit') ?? false;
  const canPublish =
    canEdit && (user?.capabilities.includes('announcement.publish') ?? false);
  const activeTab = canEdit && linkedId === null ? view.tab : 'live';
  const current = useQuery({
    ...currentAnnouncements,
    subscribed:
      canPublish || (!userPending && activeTab === 'live' && linkedId === null),
  });
  const history = useQuery({
    ...announcementHistory,
    subscribed: activeTab === 'history',
  });
  const { isPending, isError } = activeTab === 'history' ? history : current;
  const preview =
    current.isSuccess && current.fetchStatus === 'idle'
      ? current.data.announcements
      : undefined;

  const openAnnouncement = useEventCallback((next: AnnouncementView | null) => {
    void setParams({ announcement: null });
    if (next) {
      setView(next);
      return;
    }
    setView({ tab: activeTab });
    toast.info(
      canEdit
        ? '找不到這則公告，可能已移除。'
        : '這則公告已下架或已取代，目前無法查看。',
      { id: 'announcement-unavailable' },
    );
  });

  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (linkedId !== null || !view.highlightedId) return;
    const target = pageRef.current?.querySelector<HTMLElement>(
      '[aria-current="true"]',
    );
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    target.focus({ preventScroll: true });
  }, [linkedId, view]);

  return (
    <Stack ref={pageRef} sx={{ maxWidth: 780, p: 3, gap: 2 }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}
      >
        {canPublish ? (
          <Button
            startIcon={<Megaphone size={16} />}
            disabled={!preview}
            onClick={() => setPublishing(true)}
          >
            發布公告
          </Button>
        ) : null}
        <SegmentedTabs
          value={activeTab}
          onChange={(_, tab: AnnouncementView['tab']) => {
            setView({ tab });
            void setParams({ announcement: null });
          }}
          aria-label="公告列表"
          sx={{ ml: 'auto', alignSelf: 'auto' }}
        >
          <Tab
            id="announcements-live-tab"
            aria-controls="announcements-live-panel"
            value="live"
            label="目前公告"
          />
          {canEdit ? (
            <Tab
              id="announcements-history-tab"
              aria-controls="announcements-history-panel"
              value="history"
              label="歷史紀錄"
            />
          ) : null}
        </SegmentedTabs>
      </Stack>

      {linkedId !== null && !userPending ? (
        <AnnouncementLookup
          key={linkedId}
          id={linkedId}
          canEdit={canEdit}
          onResolve={openAnnouncement}
        />
      ) : isPending ? (
        <Box>載入公告中…</Box>
      ) : isError ? (
        <Callout tone="danger">無法載入公告，請重新整理頁面。</Callout>
      ) : activeTab === 'live' ? (
        <LiveAnnouncements
          live={current.data?.announcements ?? []}
          canEdit={canEdit}
          canPublish={canPublish}
          highlightedId={view.highlightedId}
        />
      ) : (
        <Stack
          role="tabpanel"
          id="announcements-history-panel"
          aria-labelledby="announcements-history-tab"
          sx={{ ...cardSx, gap: '14px' }}
        >
          <Box sx={{ ...typography.body[300], color: color.fg.neutral.muted }}>
            依最近發布時間排序，顯示公告目前的文字與狀態。不含草稿、關閉與取代事件，也不保留先前的文字及發布紀錄。
          </Box>
          <AnnouncementHistory
            announcements={history.data?.announcements ?? []}
            highlightedId={view.highlightedId}
          />
        </Stack>
      )}

      {canPublish ? (
        <PublishAnnouncementDialog
          open={publishing}
          live={preview}
          onClose={() => setPublishing(false)}
        />
      ) : null}
    </Stack>
  );
}

function LiveAnnouncements({
  live,
  canEdit,
  canPublish,
  highlightedId,
}: {
  live: readonly Announcement[];
  canEdit: boolean;
  canPublish?: boolean;
  highlightedId?: string;
}) {
  return (
    <Stack
      role="tabpanel"
      id="announcements-live-panel"
      aria-labelledby="announcements-live-tab"
      sx={{ gap: 2 }}
    >
      {live.length === 0 ? (
        <Box sx={cardSx}>
          <EmptyState
            icon={<Megaphone />}
            title="目前沒有任何公告"
            description={
              canPublish
                ? '要對外或對內廣播一句話時，按「發布公告」。'
                : undefined
            }
          />
        </Box>
      ) : (
        live.map((announcement) => (
          <LiveAnnouncement
            key={announcement.uuid}
            announcement={announcement}
            canEdit={canEdit}
            highlighted={announcement.uuid === highlightedId}
          />
        ))
      )}
    </Stack>
  );
}

function AnnouncementHistory({
  announcements,
  highlightedId,
}: {
  announcements: readonly Announcement[];
  highlightedId?: string;
}) {
  const items = announcements.flatMap((announcement) => {
    if (!announcement.publishedAt) return [];
    const target = TARGETS[announcementPlacement(announcement.placement)];

    return [
      {
        id: announcement.uuid,
        at: announcement.publishedAt,
        actor: announcement.publisher?.name,
        tone: 'danger',
        icon: <Megaphone />,
        highlighted: announcement.uuid === highlightedId,
        title: (
          <>
            <span>發布</span>
            <Badge tone={target.tone} icon={<target.Icon size={12} />}>
              {target.label}
            </Badge>
            <Badge tone={announcement.active ? 'success' : 'neutral'}>
              {announcement.active ? '顯示中' : '已下架'}
            </Badge>
          </>
        ),
        content: (
          <Box sx={{ ...typography.body[400], lineHeight: 1.65 }}>
            {announcement.content}
          </Box>
        ),
      } satisfies TimelineItem,
    ];
  });
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return <Timeline items={items} showIcons emptyText="尚無發布紀錄。" />;
}

const cardSx = {
  p: 3,
  borderRadius: `${radius.lg}px`,
  bgcolor: color.bg.neutral.default,
  border: `1px solid ${color.border.default}`,
};

function LiveAnnouncement({
  announcement,
  canEdit,
  highlighted,
}: {
  announcement: Announcement;
  canEdit: boolean;
  highlighted: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const deactivate = useSetAnnouncementActive();
  const target = TARGETS[announcementPlacement(announcement.placement)];

  function close() {
    deactivate.mutate(
      { uuid: announcement.uuid, active: false },
      { onSuccess: () => toast.success(`已關閉：「${announcement.content}」`) },
    );
  }

  return (
    <Stack
      aria-current={highlighted || undefined}
      tabIndex={highlighted ? -1 : undefined}
      sx={{
        ...cardSx,
        gap: 1.5,
        ...(highlighted && {
          borderColor: color.brand.primary.default,
          bgcolor: color.bg.primary.subtle,
          '&:focus:not(:focus-visible)': { outline: 'none' },
          '&:focus-visible': {
            outline: `${focusRing.width}px solid ${focusRing.color}`,
            outlineOffset: `${focusRing.offset}px`,
          },
        }),
      }}
    >
      <Stack direction="row" sx={{ alignItems: 'center' }}>
        <Badge tone={target.tone} icon={<target.Icon size={12} />}>
          {target.label}
        </Badge>
        <Box
          sx={{
            ml: 'auto',
            ...typography.data[300],
            color: color.fg.neutral.muted,
          }}
        >
          顯示中
        </Box>
      </Stack>

      <Box sx={{ ...typography.body[500], color: color.fg.neutral.default }}>
        {announcement.content}
      </Box>

      {announcement.publishedAt ? (
        <Box sx={{ ...typography.data[300], color: color.fg.neutral.muted }}>
          {announcement.publisher?.name
            ? `${announcement.publisher.name} `
            : null}
          於{' '}
          <time dateTime={announcement.publishedAt}>
            {timelineTimeFormatter.format(new Date(announcement.publishedAt))}
          </time>{' '}
          發布
        </Box>
      ) : null}

      {canEdit && confirming ? (
        <Stack
          sx={{
            gap: 1,
            p: 1.5,
            borderRadius: `${radius.md}px`,
            bgcolor: color.bg.danger.subtle,
          }}
        >
          <Box sx={{ ...typography.body[300], color: color.fg.danger }}>
            {announcement.placement === AnnouncementPlacement.All
              ? '關閉後即刻從前台與管理平台的所有頁面同時消失。'
              : `關閉後即刻從${target.label}所有頁面消失。`}
            內容保留在歷史紀錄。
          </Box>
          <Stack direction="row" sx={{ gap: 1 }}>
            <Button size="sm" disabled={deactivate.isPending} onClick={close}>
              確認關閉
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={deactivate.isPending}
              onClick={() => setConfirming(false)}
            >
              取消
            </Button>
          </Stack>
        </Stack>
      ) : canEdit ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setConfirming(true)}
          sx={{ alignSelf: 'flex-start' }}
        >
          關閉公告
        </Button>
      ) : null}
    </Stack>
  );
}

function PublishAnnouncementDialog({
  open,
  live,
  onClose,
}: {
  open: boolean;
  live: Announcement[] | undefined;
  onClose: () => void;
}) {
  const initialValues: Required<
    Pick<CreateAnnouncementInput, 'placement' | 'content'>
  > = { placement: AnnouncementPlacement.PublicPage, content: '' };
  const form = useForm({
    defaultValues: initialValues,
    onSubmit: (): Promise<void> => publish(),
  });
  const { placement, content } = useStore(form.store, (state) => state.values);
  const checking = useStore(form.store, (state) => state.isSubmitting);
  const cancelled = useRef(false);
  const isMounted = useIsMounted();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const [reviewedLive, setReviewedLive] = useState<Announcement[]>();
  const confirming = live !== undefined && live === reviewedLive;
  const create = useCreateAnnouncement();
  const activate = useSetAnnouncementActive();
  const draftId = create.data?.createAnnouncement.uuid;
  const writing = create.isPending || activate.isPending;
  const locked = checking || writing || create.isSuccess;
  const { queryKey } = currentAnnouncements;
  const target = TARGETS[placement];
  const text = content.trim();
  const length = [...text].length;
  const over = length > MAX_LENGTH;
  const replaced = (live ?? []).filter((announcement) => {
    const currentPlacement = announcementPlacement(announcement.placement);
    return (
      placement === AnnouncementPlacement.All ||
      currentPlacement === AnnouncementPlacement.All ||
      currentPlacement === placement
    );
  });

  function close() {
    cancelled.current = true;
    if (checking && draftId) {
      void queryClient.cancelQueries({
        queryKey: announcementQuery({ uuid: draftId }).queryKey,
        exact: true,
      });
    }
    setReviewedLive(undefined);
    onClose();
  }

  function published(message: string) {
    toast.success(message);
    create.reset();
    form.reset();
    setError(undefined);
    setReviewedLive(undefined);
    onClose();
  }

  function refreshedLive(previousCount: number | undefined) {
    const current = queryClient.getQueryState(queryKey);
    return current?.status === 'success' &&
      current.fetchStatus === 'idle' &&
      current.dataUpdateCount !== previousCount
      ? current.data?.announcements
      : undefined;
  }

  function replacementsConfirmed(
    previousCount: number | undefined,
    action: 'create' | 'activate',
  ) {
    const latest = refreshedLive(previousCount);
    if (!latest) {
      setError(
        action === 'activate'
          ? '無法核對目前公告。草稿已儲存，請重新載入公告後再確認。'
          : '無法核對目前公告，尚未建立草稿或發布。請重新載入公告後再確認。',
      );
    } else if (latest !== reviewedLive) {
      setError(
        action === 'activate'
          ? '草稿已儲存，目前公告已變更。請重新確認要取代的公告。'
          : '目前公告已變更，請重新確認要取代的公告。',
      );
    } else {
      return true;
    }
    setReviewedLive(undefined);
    return false;
  }

  async function verifyDraft(uuid: Announcement['uuid']) {
    try {
      const { announcement } = await queryClient.query({
        ...announcementQuery({ uuid }),
        staleTime: 0,
        gcTime: 0,
        retry: false,
        networkMode: 'always',
        meta: { [SILENT_ERROR_META]: true },
      });
      if (!isMounted() || cancelled.current) return false;
      if (
        !announcement ||
        announcement.content !== text ||
        announcement.placement !== placement
      ) {
        create.reset();
        setReviewedLive(undefined);
        setError(
          '原公告已變更或移除。如要另行發布，請重新確認內容和發布目標。',
        );
        return false;
      }
      if (announcement.status !== AnnouncementStatus.Draft) {
        void queryClient.invalidateQueries({
          queryKey: announcementsQuery().queryKey,
        });
        published(
          announcement.status === AnnouncementStatus.Active
            ? `已發布到${target.label}`
            : '這則公告已發布過，目前已下架。',
        );
        return false;
      }
      return true;
    } catch {
      if (isMounted() && !cancelled.current) {
        setError('無法確認原公告的狀態。請檢查網路連線後重試。');
      }
      return false;
    }
  }

  async function publish() {
    if (!open || !text || over || writing) return;
    cancelled.current = false;
    if (live && !confirming) {
      setError(undefined);
      setReviewedLive(live);
      return;
    }

    let previousCount = queryClient.getQueryState(queryKey)?.dataUpdateCount;
    await queryClient.refetchQueries({ queryKey, exact: true });
    if (!isMounted() || cancelled.current) return;
    if (!live) {
      setReviewedLive(undefined);
      setError(
        refreshedLive(previousCount)
          ? undefined
          : '無法載入目前公告。這次沒有送出發布請求，請重新載入後再確認。',
      );
      return;
    }

    setError(undefined);
    let uuid = draftId;
    if (!uuid) {
      if (!replacementsConfirmed(previousCount, 'create')) return;
      previousCount = queryClient.getQueryState(queryKey)?.dataUpdateCount;
      try {
        const result = await create.mutateAsync({
          input: { content: text, placement },
        });
        uuid = result.createAnnouncement.uuid;
      } catch {
        return;
      }
      if (!isMounted() || cancelled.current) return;
    }
    if (!(await verifyDraft(uuid))) return;
    if (!replacementsConfirmed(previousCount, 'activate')) return;
    activate.mutate(
      { uuid, active: true },
      {
        onSuccess: () => published(`已發布到${target.label}`),
        onError: () =>
          setError('無法確認是否發布成功。重試時會先檢查原公告的狀態。'),
      },
    );
  }

  return (
    <Dialog
      open={open}
      title="發布公告"
      onClose={close}
      onConfirm={() => void form.handleSubmit()}
      confirmLabel={
        !live && !checking
          ? '重新載入公告'
          : confirming
            ? '確認發布'
            : '預覽無誤，發布'
      }
      confirmDisabled={checking || !text || over}
      submitting={writing}
      error={error}
    >
      <ToggleButtonGroup
        disabled={locked}
        exclusive
        fullWidth
        aria-label="發布目標"
        value={placement}
        onChange={(_, value: AnnouncementPlacement | null) => {
          if (value) {
            form.setFieldValue('placement', value);
            setError(undefined);
            setReviewedLive(undefined);
          }
        }}
        sx={{ gap: 1 }}
      >
        {Object.entries(TARGETS).map(([value, { label, hint, Icon }]) => (
          <ToggleButton
            key={value}
            value={value}
            sx={{
              flexDirection: 'column',
              gap: '4px',
              py: 1,
              border: 'none !important',
              borderRadius: `${radius.md}px !important`,
              boxShadow: `inset 0 0 0 1px ${color.border.default}`,
              bgcolor: color.bg.neutral.subtle,
              color: color.fg.neutral.subtle,
              ...typography.label[400],
              '&.Mui-selected, &.Mui-selected:hover': {
                boxShadow: `inset 0 0 0 1.5px ${color.brand.secondary.default}`,
                bgcolor: color.bg.secondary.subtle,
                color: color.brand.secondary.subtle,
              },
            }}
          >
            <Icon size={19} />
            {label}
            <Box
              component="span"
              sx={{
                fontSize: designTokens.typography.fontSize[11],
                opacity: 0.8,
              }}
            >
              {hint}
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Callout
        tone={
          placement === AnnouncementPlacement.AdminPage ? 'info' : 'warning'
        }
      >
        {target.audience}
      </Callout>

      {replaced.length > 0 ? (
        <Stack
          sx={{
            gap: 0.5,
            p: 1.5,
            borderRadius: `${radius.md}px`,
            bgcolor: color.bg.neutral.subtle,
            border: `1px solid ${color.border.default}`,
          }}
        >
          <Box
            sx={{ ...typography.label[300], color: color.fg.neutral.default }}
          >
            發布後會取代以下公告：
          </Box>
          {replaced.map((announcement) => (
            <Box
              key={announcement.uuid}
              sx={{ ...typography.body[300], color: color.fg.neutral.subtle }}
            >
              {TARGETS[announcementPlacement(announcement.placement)].label}「
              {announcement.content}」
            </Box>
          ))}
          {replaced.some(
            (announcement) =>
              announcement.placement === AnnouncementPlacement.All,
          ) ? (
            <Box
              sx={{ ...typography.body[300], color: color.fg.neutral.subtle }}
            >
              被取代的「前台與管理平台」公告會從兩邊同時消失。
            </Box>
          ) : null}
        </Stack>
      ) : null}

      <TextInput
        disabled={locked}
        autoFocus
        required
        multiline
        minRows={2}
        label="公告文字"
        value={content}
        placeholder="例：大平村上游土石流警報，志工請暫停前往"
        onChange={(event) => {
          form.setFieldValue(
            'content',
            event.target.value.replace(/[\r\n]+/g, ' '),
          );
          setError(undefined);
          setReviewedLive(undefined);
        }}
        error={
          over ? `超過 ${length - MAX_LENGTH} 字，請縮短公告。` : undefined
        }
        helperText="純文字，不含連結、圖片與換行。"
        trailing={
          <Box
            sx={{
              alignSelf: 'flex-end',
              ...typography.data[300],
              color: over ? color.fg.danger : color.fg.neutral.muted,
            }}
          >
            {length}／{MAX_LENGTH}
          </Box>
        }
      />

      <Box
        sx={{
          borderRadius: `${radius.md}px`,
          overflow: 'hidden',
          border: `1px solid ${color.border.default}`,
          opacity: over ? 0.65 : 1,
        }}
      >
        {text ? (
          <AnnouncementBanner>{text}</AnnouncementBanner>
        ) : (
          <Box
            sx={{
              p: '10px 16px',
              ...typography.label[400],
              color: color.fg.neutral.muted,
            }}
          >
            打字之後這裡會顯示緊急公告實際的樣子
          </Box>
        )}
      </Box>

      {confirming ? (
        <Callout tone="danger">
          這則會立刻出現在{target.label}的每一頁頂部。{target.audience}
          {replaced.length > 0
            ? `同時會取代目前的 ${replaced.length} 則公告，被取代的公告會立刻停止顯示。`
            : null}
        </Callout>
      ) : null}
    </Dialog>
  );
}
