// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';

import {
  MyTaskAssignmentsDocument,
  MyTicketsDocument,
} from '@rescue-frontend/data-access';
import {
  Badge,
  designTokens,
  displayTextSize,
  EmptyState,
  Icons,
} from '@rescue-frontend/ui';

import { BACK_OFFICE_HREF } from '../role-request/portal-entry';
import { useSiteRouteState } from '../route';
import { siteGraphqlQuery } from '../session/site-clients';
import { SiteActionDrawer } from '../shell/site/site-action-drawer';
import { openMyStationReports } from '../station/suggestion/open-my-station-reports';
import {
  myClaimTicketHref,
  openClaimedTicket,
} from '../ticket/my-claims/my-claims';
import { siteNotificationKeys } from './api';
import {
  readSiteNotices,
  SITE_NOTICE_TYPE_LIST,
  ticketOfNeed,
  type SiteNotice,
  type SiteNoticeKind,
} from './site-notices';
import { useMarkNotificationsRead } from './use-mark-notifications-read';
import { useNotificationPages } from './use-notification-pages';

const { color, radius, typography } = designTokens;

/**
 * Each kind's icon and colour (prototype `KIND_META`). An application turned down is grey, not red:
 * nothing the person had is gone, and red would read as something gone wrong.
 */
const KIND_LOOKS: Record<SiteNoticeKind, { icon: ReactNode; tone: string }> = {
  claimed: {
    icon: <Icons.handHeart />,
    tone: color.brand.secondary.subtle,
  },
  assigned: {
    icon: <Icons.squareUser />,
    tone: color.brand.secondary.subtle,
  },
  'need-full': { icon: <Icons.circleCheck />, tone: color.fg.success },
  'called-off': { icon: <Icons.circleMinus />, tone: color.fg.danger },
  // Not in the prototype, which has no notice for a duplicate review.
  merged: { icon: <Icons.merge />, tone: color.brand.secondary.subtle },
  // Not in the prototype either. A warning, not red: the ticket stands, only something in it may be
  // wrong.
  'audit-issue': { icon: <Icons.triangleAlert />, tone: color.fg.warning },
  'role-approved': { icon: <Icons.badgeCheck />, tone: color.fg.success },
  'role-rejected': {
    icon: <Icons.badgeX />,
    tone: color.fg.neutral.subtle,
  },
  // Not in the prototype, which has no notice for a station suggestion. Grey when not adopted, as an
  // application turned down is.
  'suggestion-adopted': {
    icon: <Icons.clipboardCheck />,
    tone: color.fg.success,
  },
  'suggestion-consulted': {
    icon: <Icons.clipboardList />,
    tone: color.brand.secondary.subtle,
  },
  'suggestion-not-adopted': {
    icon: <Icons.clipboardX />,
    tone: color.fg.neutral.subtle,
  },
};

interface SiteNotifyDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Opens the 申請管理權限 drawer, which the shell holds, for an application turned down. */
  onOpenApplication?: () => void;
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <Stack
      sx={{ alignItems: 'center', gap: 1.5, py: 4, px: 2, textAlign: 'center' }}
    >
      <Typography
        sx={{
          color: color.fg.neutral.subtle,
          fontSize: displayTextSize[13],
          lineHeight: 1.6,
          textWrap: 'pretty',
        }}
      >
        {children}
      </Typography>
    </Stack>
  );
}

// What brings a notice, one short line each: in a phone's drawer a paragraph would not show three.
const EMPTY_REASONS = [
  { icon: Icons.handHeart, text: '有人承接了你建立的求助' },
  { icon: Icons.circleMinus, text: '你承接的任務有異動' },
  { icon: Icons.badgeCheck, text: '你的申請有審核結果' },
  { icon: Icons.clipboardCheck, text: '你回報的站點有審核結果' },
];

/**
 * No notice yet (prototype `SiteNotifyEmpty`): what the drawer is for and what will bring something,
 * so an empty drawer does not read as a broken one. No button: notices come from what others do.
 * It stands in for the drawer's subtitle, which would say the same again.
 */
function SiteNotifyEmpty() {
  return (
    <Box role="status">
      <EmptyState
        prominent
        icon={<Icons.bellOff />}
        title="目前沒有通知"
        description="有新動態時會出現在這裡。"
        action={
          <Stack
            component="ul"
            sx={{
              m: 0,
              mt: 0.5,
              px: 2,
              py: 1.5,
              gap: 1,
              width: '100%',
              maxWidth: 300,
              listStyle: 'none',
              textAlign: 'left',
              borderRadius: `${radius.md}px`,
              bgcolor: color.bg.neutral.subtle,
            }}
          >
            {EMPTY_REASONS.map(({ icon: Icon, text }) => (
              <Stack
                key={text}
                component="li"
                direction="row"
                sx={{
                  alignItems: 'center',
                  gap: 1,
                  color: color.fg.neutral.subtle,
                  fontSize: displayTextSize[13],
                  lineHeight: 1.5,
                }}
              >
                <Icon
                  aria-hidden
                  sx={{
                    fontSize: designTokens.iconSize[16],
                    flexShrink: 0,
                    color: color.fg.neutral.muted,
                  }}
                />
                {text}
              </Stack>
            ))}
          </Stack>
        }
      />
    </Box>
  );
}

/**
 * One notice (prototype `site-notify.jsx:204-226`): bold and shaded until read. A notice with a
 * ticket to open links to it, and an approval to 管理平台; one that opens a drawer is a button; the
 * rest only mark it read, and once read do nothing. No ticket number, which is a uuid here.
 */
function SiteNoticeRow({
  notice,
  href,
  onClick,
}: {
  notice: SiteNotice;
  href: string | null;
  onClick: (event: MouseEvent<HTMLElement>) => void;
}) {
  const look = KIND_LOOKS[notice.kind];
  const sx = {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    gap: 1.5,
    width: '100%',
    p: 1.5,
    textAlign: 'left',
    borderRadius: `${radius.md}px`,
    border: `1px solid ${color.border.default}`,
    bgcolor: notice.read ? 'transparent' : color.bg.neutral.subtle,
  } as const;
  const content = (
    <>
      <Box
        sx={{
          display: 'grid',
          mt: '2px',
          flexShrink: 0,
          color: look.tone,
          '& svg': { fontSize: designTokens.iconSize.md },
        }}
      >
        {look.icon}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          sx={{
            color: color.fg.neutral.default,
            fontSize: displayTextSize[14],
            lineHeight: 1.5,
            fontWeight: notice.read ? 500 : 700,
            textWrap: 'pretty',
          }}
        >
          {notice.title}
        </Typography>
        <Typography
          sx={{
            mt: 0.25,
            color: color.fg.neutral.subtle,
            fontSize: displayTextSize[13],
            lineHeight: 1.6,
            textWrap: 'pretty',
          }}
        >
          {notice.body}
        </Typography>
        {notice.at ? (
          <Typography
            sx={{
              mt: 0.5,
              color: color.fg.neutral.muted,
              fontFamily: typography.data[300].fontFamily,
              fontSize: displayTextSize[11],
              lineHeight: 1.4,
            }}
          >
            {notice.at}
          </Typography>
        ) : null}
      </Box>
      {notice.read ? null : (
        <Badge tone="warning" variant="subtle" sx={{ flexShrink: 0 }}>
          新
        </Badge>
      )}
    </>
  );

  return href ? (
    <ButtonBase LinkComponent={Link} href={href} onClick={onClick} sx={sx}>
      {content}
    </ButtonBase>
  ) : (
    // A notice that opens a drawer stays a button once read; the rest have nothing more to do.
    <ButtonBase
      disabled={
        notice.read && !notice.opensStationReports && !notice.opensApplication
      }
      onClick={onClick}
      sx={sx}
    >
      {content}
    </ButtonBase>
  );
}

/**
 * What the drawer holds. Mounted at each opening — the drawer's content unmounts once closed — so
 * the notices are read afresh, and with them 我的任務's two lists, which say which ticket each
 * notice's need is on.
 */
function SiteNotifyContent({
  onClose,
  onOpenApplication,
  onEmpty,
}: Pick<SiteNotifyDrawerProps, 'onClose' | 'onOpenApplication'> & {
  onEmpty: (empty: boolean) => void;
}) {
  const route = useSiteRouteState();
  const requests = useQuery(siteGraphqlQuery(MyTicketsDocument, {}));
  const claims = useQuery(siteGraphqlQuery(MyTaskAssignmentsDocument, {}));
  const { list, notices, searching } = useNotificationPages({
    listKey: siteNotificationKeys.list,
    types: SITE_NOTICE_TYPE_LIST,
    read: readSiteNotices,
  });
  const markRead = useMarkNotificationsRead({
    listKey: siteNotificationKeys.list,
    invalidateKeys: [siteNotificationKeys.all],
  });

  // A list that could not be read leaves its needs' notices unlinked rather than holding up the rest.
  const listsSettled =
    Boolean(requests.data || requests.error) &&
    Boolean(claims.data || claims.error);
  // Told once the notices are in, and not taken back while they load again at the next opening:
  // the subtitle would come and go each time. A page that shows nothing is not empty while another
  // follows it, as the site shows only some kinds of notice; a read that fails puts the subtitle back
  // beside its message.
  const empty =
    notices && listsSettled
      ? notices.length === 0 && !list.hasNextPage
      : list.isError
        ? false
        : null;

  useEffect(() => {
    if (empty !== null) {
      onEmpty(empty);
    }
  }, [empty, onEmpty]);

  if (!notices || !listsSettled) {
    return list.isError ? (
      <Notice>讀不到通知，請稍後再試一次。</Notice>
    ) : (
      <Notice>載入中…</Notice>
    );
  }

  const lists = {
    requests: requests.data?.myTickets ?? [],
    claims: claims.data?.myTaskAssignments ?? [],
  };
  const unread = notices.filter((notice) => !notice.read);

  const openNotice = (
    event: MouseEvent<HTMLElement>,
    notice: SiteNotice,
    ticketUuid: string | null,
  ) => {
    if (!notice.read) {
      markRead.mutate([notice.uuid]);
    }

    if (notice.opensStationReports) {
      onClose();
      openMyStationReports(notice.suggestionUuid);
      return;
    }

    if (notice.opensApplication) {
      onClose();
      onOpenApplication?.();
      return;
    }

    if (notice.opensBackOffice) {
      onClose();
      return;
    }

    if (!ticketUuid) {
      return;
    }

    const opening = openClaimedTicket(route, ticketUuid);

    if ('select' in opening) {
      // Already on the ticket list: the link would change only `?id=`, which it does not reread.
      event.preventDefault();
      route.replace(opening.select);
    }

    onClose();
  };

  return (
    <Stack spacing={1}>
      {unread.length > 0 ? (
        <ButtonBase
          onClick={() => markRead.mutate(unread.map((notice) => notice.uuid))}
          sx={{
            alignSelf: 'flex-end',
            px: 0.5,
            color: color.brand.secondary.default,
            fontSize: displayTextSize[12],
            fontWeight: 500,
            lineHeight: 1.4,
          }}
        >
          全部標為已讀
        </ButtonBase>
      ) : null}

      {empty ? (
        <SiteNotifyEmpty />
      ) : notices.length === 0 ? (
        // Not empty, so more follow: a round read without finding any, or a read that failed.
        <Notice>
          {searching
            ? '載入中…'
            : list.isFetchNextPageError
              ? '讀不到通知，請稍後再試一次。'
              : '最近的通知都是管理平台的，這裡不顯示。'}
        </Notice>
      ) : (
        notices.map((notice) => {
          const ticketUuid =
            notice.ticketUuid ??
            (notice.needUuid ? ticketOfNeed(notice.needUuid, lists) : null);

          return (
            <SiteNoticeRow
              key={notice.uuid}
              notice={notice}
              href={
                notice.opensBackOffice
                  ? BACK_OFFICE_HREF
                  : ticketUuid
                    ? myClaimTicketHref(ticketUuid)
                    : null
              }
              onClick={(event) => openNotice(event, notice, ticketUuid)}
            />
          );
        })
      )}

      {list.hasNextPage && !searching ? (
        <ButtonBase
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
          sx={{
            alignSelf: 'center',
            py: 1,
            px: 1.5,
            color: color.brand.secondary.default,
            fontSize: displayTextSize[13],
            fontWeight: 500,
          }}
        >
          {list.isFetchingNextPage ? '載入中…' : '載入更多'}
        </ButtonBase>
      ) : null}
    </Stack>
  );
}

/**
 * 通知 (prototype `SiteNotifyDrawer`, `site-notify.jsx:150-230`): what is about the viewer, newest
 * first. The site's action drawer, as 我的任務 is: a sheet from the bottom on a phone.
 */
export function SiteNotifyDrawer({
  open,
  onClose,
  onOpenApplication,
}: SiteNotifyDrawerProps) {
  // While the empty state is shown, it says what the subtitle would, so the subtitle goes.
  const [empty, setEmpty] = useState(false);

  return (
    <SiteActionDrawer
      open={open}
      title="通知"
      subtitle={
        empty
          ? undefined
          : '有人承接你的需求、你承接的任務有異動、申請或站點回報有審核結果，都會出現在這裡。'
      }
      onClose={onClose}
    >
      <SiteNotifyContent
        onClose={onClose}
        onOpenApplication={onOpenApplication}
        onEmpty={setEmpty}
      />
    </SiteActionDrawer>
  );
}
