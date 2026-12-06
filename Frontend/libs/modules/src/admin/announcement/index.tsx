// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { useForm, useStore } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';

import {
  Box,
  Stack,
  Tab,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import { Globe, Globe2, Lock, Megaphone } from 'lucide-react';
import { useQueryStates } from 'nuqs';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  AnnouncementFilter,
  AnnouncementPlacement,
  announcementsQuery,
  useAnnouncements,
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

function announcementPlacement(placement: Announcement['placement']) {
  switch (placement) {
    case AnnouncementPlacement.PublicPage:
    case AnnouncementPlacement.All:
      return placement;
    default:
      return AnnouncementPlacement.AdminPage;
  }
}

function announcementsVariables(canEdit: boolean) {
  return {
    filter: canEdit ? AnnouncementFilter.All : AnnouncementFilter.Active,
    placement: AnnouncementPlacement.All,
  };
}

export function AnnouncementPage() {
  const [publishing, setPublishing] = useState(false);
  const [tab, setTab] = useState<'live' | 'history'>('live');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [scrollNonce, setScrollNonce] = useState(0);
  const [{ announcement: linkedAnnouncementId }, setAnnouncementParams] =
    useQueryStates(ADMIN_ROUTE_PARSERS['/announcements']);
  const { data: user, isPending: userPending } = useCurrentUser();
  const canEdit = user?.capabilities.includes('announcement.edit') ?? false;
  const canPublish =
    canEdit && (user?.capabilities.includes('announcement.publish') ?? false);
  const activeTab = canEdit ? tab : 'live';
  const { data, isPending, isError, refetch } = useAnnouncements(
    announcementsVariables(canEdit),
    {
      enabled: !userPending,
    },
  );
  const queryClient = useQueryClient();
  const live =
    data?.announcements.filter((announcement) => announcement.active) ?? [];
  const history =
    data?.announcements
      .flatMap((announcement) => {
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
      })
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()) ??
    [];

  // One-shot deep link, like `/map?zone=`: a fetch started after the link opens decides the tab once.
  // The param is then cleared, also when the fetch fails, so later refetches never jump tabs and
  // re-clicking the same bell notice scrolls again.
  useEffect(() => {
    if (!linkedAnnouncementId || userPending) return;
    let cancelled = false;

    void (async () => {
      // A fetch in flight may predate the link, and `refetch` joins it when the cache is empty.
      await queryClient.cancelQueries({
        queryKey: announcementsQuery(announcementsVariables(canEdit)).queryKey,
        exact: true,
      });
      let result = await refetch();
      // A mutation's invalidation can replace this fetch; wait for the replacement to settle.
      while (result.isFetching && !cancelled) {
        result = await refetch({ cancelRefetch: false });
      }
      if (cancelled) return;

      void setAnnouncementParams({ announcement: null });
      if (result.isError || !result.data) return;

      const match = result.data.announcements.find(
        (announcement) => announcement.uuid === linkedAnnouncementId,
      );
      const targetTab = match?.active
        ? 'live'
        : canEdit && match?.publishedAt
          ? 'history'
          : null;

      if (targetTab) {
        setTab(targetTab);
        setHighlightedId(linkedAnnouncementId);
        setScrollNonce((n) => n + 1);
      } else {
        setHighlightedId(null);
        toast.info(
          canEdit
            ? '找不到這則公告，可能已移除。'
            : '這則公告已下架或已取代，目前無法查看。',
          { id: 'announcement-unavailable' },
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    linkedAnnouncementId,
    userPending,
    canEdit,
    queryClient,
    refetch,
    setAnnouncementParams,
  ]);

  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!highlightedId) return;
    const escaped = CSS.escape(highlightedId);
    const target = pageRef.current?.querySelector<HTMLElement>(
      `[data-announcement-id="${escaped}"], [data-timeline-id="${escaped}"]`,
    );
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    target.focus({ preventScroll: true });
  }, [highlightedId, scrollNonce]);

  return (
    <Stack ref={pageRef} sx={{ maxWidth: 780, p: 3, gap: 2 }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}
      >
        {canPublish ? (
          <Button
            startIcon={<Megaphone size={16} />}
            disabled={!data}
            onClick={() => setPublishing(true)}
          >
            發布公告
          </Button>
        ) : null}
        <SegmentedTabs
          value={activeTab}
          onChange={(_, value: 'live' | 'history') => {
            setTab(value);
            setHighlightedId(null);
            void setAnnouncementParams({ announcement: null });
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

      {isPending ? (
        <Box>載入公告中…</Box>
      ) : isError ? (
        <Callout tone="danger">無法載入公告，請重新整理頁面。</Callout>
      ) : activeTab === 'live' ? (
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
          <Timeline items={history} showIcons emptyText="尚無發布紀錄。" />
        </Stack>
      )}

      {canPublish ? (
        <PublishAnnouncementDialog
          open={publishing}
          live={live}
          onClose={() => setPublishing(false)}
        />
      ) : null}
    </Stack>
  );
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
      data-announcement-id={announcement.uuid}
      tabIndex={highlighted ? -1 : undefined}
      sx={{
        ...cardSx,
        gap: 1.5,
        borderColor: highlighted
          ? color.brand.primary.default
          : color.border.default,
        bgcolor: highlighted
          ? color.bg.primary.subtle
          : color.bg.neutral.default,
        '&:focus:not(:focus-visible)': { outline: 'none' },
        '&:focus-visible': {
          outline: `${focusRing.width}px solid ${focusRing.color}`,
          outlineOffset: `${focusRing.offset}px`,
        },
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
  live: Announcement[];
  onClose: () => void;
}) {
  const initialValues: Required<
    Pick<CreateAnnouncementInput, 'placement' | 'content'>
  > = { placement: AnnouncementPlacement.PublicPage, content: '' };
  const form = useForm({
    defaultValues: initialValues,
    onSubmit: (): void => publish(),
  });
  const { placement, content } = useStore(form.store, (state) => state.values);
  const [confirming, setConfirming] = useState(false);
  const create = useCreateAnnouncement();
  const activate = useSetAnnouncementActive();
  const submitting = create.isPending || activate.isPending;
  const target = TARGETS[placement];
  const text = content.trim();
  const length = [...text].length;
  const over = length > MAX_LENGTH;
  const replaced = live.filter((announcement) => {
    const currentPlacement = announcementPlacement(announcement.placement);
    return (
      placement === AnnouncementPlacement.All ||
      currentPlacement === AnnouncementPlacement.All ||
      currentPlacement === placement
    );
  });

  function activateDraft(uuid: Announcement['uuid']) {
    activate.mutate(
      { uuid, active: true },
      {
        onSuccess: () => {
          toast.success(`已發布到${target.label}`);
          create.reset();
          form.reset();
          setConfirming(false);
          onClose();
        },
      },
    );
  }

  function publish() {
    if (!text || over || submitting) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    if (create.data) {
      activateDraft(create.data.createAnnouncement.uuid);
    } else {
      create.mutate(
        { input: { content: text, placement } },
        {
          onSuccess: ({ createAnnouncement }) =>
            activateDraft(createAnnouncement.uuid),
        },
      );
    }
  }

  return (
    <Dialog
      open={open}
      title="發布公告"
      onClose={onClose}
      onConfirm={() => void form.handleSubmit()}
      confirmLabel={confirming ? '確認發布' : '預覽無誤，發布'}
      confirmDisabled={!text || over}
      submitting={submitting}
    >
      <ToggleButtonGroup
        disabled={submitting || create.isSuccess}
        exclusive
        fullWidth
        aria-label="發布目標"
        value={placement}
        onChange={(_, value: AnnouncementPlacement | null) => {
          if (value) {
            form.setFieldValue('placement', value);
            setConfirming(false);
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
        disabled={submitting || create.isSuccess}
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
          setConfirming(false);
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
