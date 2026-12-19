// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import { useCallback } from 'react';
import {
  Building2,
  CheckCheck,
  ClipboardCheck,
  Copy,
  Flag,
  Inbox,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';

import { useCurrentUser } from '@rescue-frontend/data-access/admin';
import {
  Button,
  designTokens,
  EmptyState,
  SheetFrame,
  SheetLayout,
  Tag,
  VisuallyHidden,
} from '@rescue-frontend/ui';

import {
  groupAdminNotices,
  isUnreadNotice,
  ADMIN_NOTICE_GROUPS,
  noticeHrefFrom,
  readAdminNotices,
  type AdminNotice,
  type AdminNoticeGroup,
  type AdminNoticeKind,
} from './admin-notices';
import { StatTilesRetry } from '../admin/shared/stat-tiles';
import { canOpenAdminHref } from '../shell/admin/nav';
import { adminNotificationKeys } from './api';
import { useMarkNotificationsRead } from './use-mark-notifications-read';
import { useNotificationPages } from './use-notification-pages';

const { color, iconSize, primitives, radius, typography } = designTokens;

/** The sheet's own body padding (`flushBody` hands it to the content): 16px on mobile, 24px above. */
const BODY_PADDING = { mobile: 2, tablet: 3 } as const;

type Tone = 'warning' | 'info' | 'neutral';

/** A tone's icon colour, as its tag's (prototype `TYPES[].fg`). */
const TONE_FG: Record<Tone, string> = {
  warning: color.fg.warning,
  info: color.fg.info,
  neutral: color.fg.neutral.subtle,
};

/** Each kind's label, icon and tone (prototype `TYPES`). */
const KIND_LOOKS: Record<
  AdminNoticeKind,
  { label: string; Icon: LucideIcon; tone: Tone }
> = {
  suggestion: { label: '站點修改建議', Icon: ClipboardCheck, tone: 'warning' },
  dedup: { label: '疑似重複', Icon: Copy, tone: 'warning' },
  role: { label: '權限申請', Icon: UserPlus, tone: 'warning' },
  assign: { label: '指派', Icon: Flag, tone: 'info' },
  team: { label: '團隊', Icon: Users, tone: 'info' },
  station: { label: '站點動態', Icon: Building2, tone: 'neutral' },
};

const GROUP_COLORS: Record<AdminNoticeGroup, string> = {
  act: color.fg.warning,
  team: color.fg.neutral.subtle,
};

const EMPTY_REASONS: { kind: AdminNoticeKind; text: string }[] = [
  { kind: 'suggestion', text: '站點有修改建議待你審核' },
  { kind: 'dedup', text: '有資料疑似重複，待審' },
  { kind: 'role', text: '有人申請管理權限' },
  { kind: 'assign', text: '站點、責任區指派給你的團隊' },
  { kind: 'team', text: '加入團隊、團隊暫停' },
];

function Line({ children }: { children: string }) {
  return (
    <Typography
      sx={{
        ...typography.body[300],
        py: 4,
        px: 2,
        textAlign: 'center',
        color: color.fg.neutral.subtle,
      }}
    >
      {children}
    </Typography>
  );
}

/** The list did not load: 讀不到通知 with its 重試, as the counts above a list say it (STAT-109). */
function ReadFailed({
  retrying,
  onRetry,
}: {
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <Stack sx={{ alignItems: 'center', py: 4 }}>
      <StatTilesRetry
        message="讀不到通知"
        retrying={retrying}
        onRetry={onRetry}
      />
    </Stack>
  );
}

/** The tag beside a request's kind once someone has decided it (a design question, kept in one place). */
const RESOLVED_TAG = '已處理';

/**
 * One notice (prototype `NotifyRow`): bold and shaded until read. One with nowhere to go is a
 * button only while unread, since its click only marks it read.
 */
function NoticeRow({
  notice,
  onOpen,
}: {
  notice: AdminNotice;
  onOpen: (notice: AdminNotice) => void;
}) {
  const look = KIND_LOOKS[notice.kind];
  const unread = isUnreadNotice(notice);
  // Read and with no link, a click would do nothing: it is not a button any more.
  const inert = notice.href === null && !unread;
  const rowSx = {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    gap: '12px',
    width: '100%',
    p: '14px 16px',
    textAlign: 'left',
    borderBottom: `1px solid ${color.bg.neutral.sunken}`,
    bgcolor: unread ? color.bg.info.subtle : 'transparent',
  } as const;

  const content = (
    <>
      <Box
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 34,
          height: 34,
          flexShrink: 0,
          borderRadius: `${radius.full}px`,
          bgcolor: color.bg.neutral.subtle,
          color: TONE_FG[look.tone],
        }}
      >
        <look.Icon size={iconSize.md} aria-hidden />
      </Box>
      <Stack sx={{ flex: 1, minWidth: 0, gap: '4px' }}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: '7px' }}>
          <Tag tone={look.tone} size="sm">
            {look.label}
          </Tag>
          {notice.resolved ? (
            <Tag tone="neutral" size="sm">
              {RESOLVED_TAG}
            </Tag>
          ) : null}
          {notice.ago ? (
            <Typography
              sx={{
                ...typography.data[300],
                ml: 'auto',
                whiteSpace: 'nowrap',
                color: color.fg.neutral.muted,
              }}
            >
              {notice.ago}
            </Typography>
          ) : null}
        </Stack>
        {unread ? <VisuallyHidden>未讀</VisuallyHidden> : null}
        <Typography
          sx={{
            ...typography.body[400],
            fontWeight: unread
              ? primitives.fontWeight.bold
              : primitives.fontWeight.regular,
            color: color.fg.neutral.default,
            overflowWrap: 'anywhere',
          }}
        >
          {notice.summary}
        </Typography>
        {notice.detail ? (
          <Typography
            sx={{
              ...typography.body[300],
              color: color.fg.neutral.muted,
              overflowWrap: 'anywhere',
            }}
          >
            {notice.detail}
          </Typography>
        ) : null}
      </Stack>
      {unread ? (
        <Box
          aria-hidden
          sx={{
            width: 9,
            height: 9,
            flexShrink: 0,
            mt: '12px',
            borderRadius: `${radius.full}px`,
            bgcolor: color.bg.primary.default,
          }}
        />
      ) : null}
    </>
  );

  return inert ? (
    <Box sx={rowSx}>{content}</Box>
  ) : (
    <ButtonBase onClick={() => onOpen(notice)} sx={rowSx}>
      {content}
    </ButtonBase>
  );
}

/**
 * Nothing yet (prototype `WGNotifyEmpty`): what the list is for and what will bring something, with
 * each kind's own icon so the first notice is recognised. No button: notices come from what others do.
 */
function AdminNotifyEmpty() {
  return (
    <Box role="status">
      <EmptyState
        prominent
        icon={<Inbox />}
        title="目前沒有通知"
        description="有新動態時會自動出現在這裡，不需要重新整理。"
        action={
          <Stack
            component="ul"
            sx={{
              m: 0,
              mt: 0.5,
              px: 2,
              py: 1.5,
              gap: '10px',
              width: '100%',
              maxWidth: 320,
              listStyle: 'none',
              textAlign: 'left',
              borderRadius: `${radius.md}px`,
              bgcolor: color.bg.neutral.subtle,
            }}
          >
            {EMPTY_REASONS.map(({ kind, text }) => {
              const { Icon, tone } = KIND_LOOKS[kind];

              return (
                <Stack
                  key={kind}
                  component="li"
                  direction="row"
                  sx={{
                    ...typography.body[300],
                    alignItems: 'center',
                    gap: '10px',
                    color: color.fg.neutral.subtle,
                  }}
                >
                  <Icon size={16} aria-hidden color={TONE_FG[tone]} />
                  {text}
                </Stack>
              );
            })}
          </Stack>
        }
      />
    </Box>
  );
}

interface AdminNotifySheetProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 通知清單, what the 通知鈴鐺 opens (`wg-notify.jsx`; 🔒 Sucre: a 清單, never a 抽屜): what waits for
 * the back office, then its team's news, urgent first and then newest (the backend's order).
 * Opening it marks nothing read; only a row's click or 全部標為已讀 does.
 */
export function AdminNotifySheet({ open, onClose }: AdminNotifySheetProps) {
  return (
    <SheetFrame
      open={open}
      onClose={onClose}
      width={460}
      variant="admin"
      ariaLabel="通知"
    >
      <AdminNotifyContent onClose={onClose} />
    </SheetFrame>
  );
}

function AdminNotifyContent({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { data: user } = useCurrentUser();
  const capabilities = user?.capabilities;
  // Where a request lands depends on who reads it, so the viewer's capabilities go in with the rows.
  const readNotices = useCallback(
    (rows: Parameters<typeof readAdminNotices>[0]) =>
      readAdminNotices(rows, new Date(), capabilities ?? []),
    [capabilities],
  );
  // A staff member's newest page can be all site notices: the hook reads on without a tap.
  const { list, notices, searching } = useNotificationPages({
    listKey: adminNotificationKeys.list,
    read: readNotices,
  });
  // The admin app shows no site bell, so only its own notices are read again.
  const markRead = useMarkNotificationsRead({
    listKey: adminNotificationKeys.list,
    invalidateKeys: [adminNotificationKeys.all],
  });

  const groups = notices ? groupAdminNotices(notices) : [];
  const unread = notices ? notices.filter(isUnreadNotice) : [];

  const openNotice = (notice: AdminNotice) => {
    if (!notice.read) {
      markRead.mutate([notice.uuid]);
    }

    // Nowhere to go: it is marked read and the list stays open.
    if (notice.href === null) {
      return;
    }

    onClose();
    // 你已加入團隊 and 團隊已暫停 go to members too, who may not open 團隊; and whoever opens a
    // notice may be acting as another identity by then. Rather than 沒有權限, they land on 總覽.
    const href = canOpenAdminHref(notice.href, user?.capabilities ?? [])
      ? notice.href
      : '/';
    router.push(
      noticeHrefFrom(href, window.location.pathname, window.location.search),
    );
  };

  return (
    <SheetLayout
      flushBody
      title={
        <Box
          component="span"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: '9px' }}
        >
          通知
          {unread.length > 0 ? (
            <Tag tone="info">{unread.length} 則未讀</Tag>
          ) : null}
        </Box>
      }
      subtitle="等你處理的事，以及跟你團隊有關的動態"
      toolbar={
        // Left out with nothing listed: there is nothing to call read (prototype).
        notices && notices.length > 0 ? (
          <Stack direction="row" sx={{ alignItems: 'center', gap: '10px' }}>
            <Typography
              sx={{ ...typography.body[300], color: color.fg.neutral.muted }}
            >
              開啟這份清單只會清掉鈴鐺上的數字，不會把任何一則標成已讀。
            </Typography>
            {/* The prototype's white, grey-ruled tool button: BTN-109 `neutral`. */}
            <Button
              variant="neutral"
              size="sm"
              startIcon={<CheckCheck size={iconSize.sm} />}
              disabled={unread.length === 0 || markRead.isPending}
              onClick={() =>
                markRead.mutate(unread.map((notice) => notice.uuid))
              }
              // Never narrower than its label: on a phone the caption wraps instead.
              sx={{ ml: 'auto', whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              全部標為已讀
            </Button>
          </Stack>
        ) : null
      }
      footer={
        <Typography
          sx={{
            ...typography.body[300],
            flex: 1,
            color: color.fg.neutral.muted,
          }}
        >
          只保留 90 天內的通知
        </Typography>
      }
    >
      {/* `flushBody`: the rows and the sticky headers run edge to edge; the other states pad themselves. */}
      <Box>
        {!notices ? (
          <Box sx={{ p: BODY_PADDING }}>
            {list.isError ? (
              <ReadFailed
                retrying={list.isFetching}
                onRetry={() => void list.refetch()}
              />
            ) : (
              <Line>載入中…</Line>
            )}
          </Box>
        ) : notices.length === 0 && searching ? (
          <Box sx={{ p: BODY_PADDING }}>
            <Line>載入中…</Line>
          </Box>
        ) : notices.length === 0 && list.isFetchNextPageError ? (
          <Box sx={{ p: BODY_PADDING }}>
            <ReadFailed
              retrying={list.isFetchingNextPage}
              onRetry={() => void list.fetchNextPage()}
            />
          </Box>
        ) : notices.length === 0 ? (
          // Only the site's notices so far: for the back office that is no notices (Sucre).
          <Box sx={{ p: BODY_PADDING }}>
            <AdminNotifyEmpty />
          </Box>
        ) : (
          groups.map(({ group, notices: inGroup, unread: groupUnread }) => {
            const { title, hint } = ADMIN_NOTICE_GROUPS[group];

            return (
              <Box component="section" key={group} aria-label={title}>
                <Stack
                  direction="row"
                  sx={{
                    position: 'sticky',
                    top: 0,
                    zIndex: 1,
                    alignItems: 'baseline',
                    gap: '8px',
                    p: '10px 16px 8px',
                    bgcolor: color.bg.neutral.default,
                    borderBottom: `1px solid ${color.border.default}`,
                  }}
                >
                  <Typography
                    sx={{
                      ...typography.label[400],
                      color: GROUP_COLORS[group],
                    }}
                  >
                    {title}
                  </Typography>
                  {groupUnread > 0 ? (
                    <Typography
                      sx={{
                        ...typography.data[300],
                        color: color.fg.neutral.muted,
                      }}
                    >
                      {groupUnread} 則未讀
                    </Typography>
                  ) : null}
                  <Typography
                    sx={{
                      ...typography.body[300],
                      ml: 'auto',
                      color: color.fg.neutral.muted,
                    }}
                  >
                    {hint}
                  </Typography>
                </Stack>
                {inGroup.map((notice) => (
                  <NoticeRow
                    key={notice.uuid}
                    notice={notice}
                    onOpen={openNotice}
                  />
                ))}
              </Box>
            );
          })
        )}

        {/* Not under 讀不到通知: its 重試 reads that page already. */}
        {list.hasNextPage &&
        !searching &&
        !(notices?.length === 0 && list.isFetchNextPageError) ? (
          <Stack sx={{ alignItems: 'center', p: BODY_PADDING }}>
            <Button
              variant="ghost"
              size="sm"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? '載入中…' : '載入更多'}
            </Button>
          </Stack>
        ) : null}
      </Box>
    </SheetLayout>
  );
}
