// SPDX-License-Identifier: GPL-3.0-only
'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';

import { VisuallyHidden } from '@rescue-frontend/ui';

export function NewTabLink({
  children,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link {...props} target="_blank" rel="noopener noreferrer">
      {children}
      <VisuallyHidden>（另開分頁）</VisuallyHidden>
    </Link>
  );
}
