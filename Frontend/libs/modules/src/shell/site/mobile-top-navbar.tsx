// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Suspense } from 'react';

import { Box, ButtonBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';

import {
  designTokens,
  getRescueColorScheme,
  Icons,
  layoutSizes,
} from '@rescue-frontend/ui';

import { SiteNotifyBell } from '../../notification';
import {
  SiteHeaderSearchInput,
  SiteHeaderSearchInputFallback,
} from './header-search-input';
import { SiteSignInButton } from './sign-in-button';
import { SiteUserMenu } from './user-menu';

interface SiteMobileTopNavBarProps {
  isAuthenticated?: boolean;
  onMenuClick: () => void;
  userName?: string;
  /** Opens the application drawer, which the shell holds, from the bell's notice of an answer. */
  onOpenRoleRequestAnswer?: () => void;
  onSignIn?: () => void;
  onSignOut?: () => void;
}

/**
 * 前台行動版頂部導覽列：左側選單鈕開啟側欄抽屜、中央顯示目前模組、右側為通知與使用者選單。
 */
export function SiteMobileTopNavBar({
  isAuthenticated = false,
  onMenuClick,
  userName,
  onOpenRoleRequestAnswer,
  onSignIn,
  onSignOut,
}: SiteMobileTopNavBarProps) {
  const palette = getRescueColorScheme(useTheme()).adminShell.topNavBar;

  return (
    <Box
      component="header"
      sx={{
        width: '100%',
        height: layoutSizes.site.mobileTopNavBarHeight,
        display: 'grid',
        // The right one as wide as what it holds: the bell and the account, or the sign-in button.
        gridTemplateColumns: '40px minmax(0, 1fr) auto',
        alignItems: 'center',
        columnGap: 1,
        px: 2,
        bgcolor: palette.frame,
        borderBottom: `1px solid ${palette.border}`,
      }}
    >
      <ButtonBase
        disableRipple
        aria-label="開啟側欄"
        onClick={onMenuClick}
        sx={{
          width: 40,
          height: 40,
          borderRadius: `${designTokens.radius.md}px`,
          color: palette.brandText,
          '&:hover': {
            bgcolor: palette.avatarHover,
          },
        }}
      >
        <Icons.menu sx={{ fontSize: designTokens.iconSize.lg }} />
      </ButtonBase>

      <Box
        sx={{
          minWidth: 0,
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <Suspense fallback={<SiteHeaderSearchInputFallback compact />}>
          <SiteHeaderSearchInput compact />
        </Suspense>
      </Box>

      <Box
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 0.5,
        }}
      >
        {isAuthenticated ? (
          <SiteNotifyBell
            size={40}
            ringColor={palette.frame}
            onOpenApplication={onOpenRoleRequestAnswer}
          />
        ) : null}
        {isAuthenticated ? (
          <SiteUserMenu userName={userName} onSignOut={onSignOut} />
        ) : (
          <SiteSignInButton compact onClick={onSignIn} />
        )}
      </Box>
    </Box>
  );
}
