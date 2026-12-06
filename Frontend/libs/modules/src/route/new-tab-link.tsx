// SPDX-License-Identifier: GPL-3.0-only
'use client';

import Link from 'next/link';
import { forwardRef, type ComponentProps } from 'react';

// A new tab, so the admin keeps the page they came from.
export const NewTabLink = forwardRef<
  HTMLAnchorElement,
  ComponentProps<typeof Link>
>(function NewTabLink(props, ref) {
  return (
    <Link ref={ref} {...props} target="_blank" rel="noopener noreferrer" />
  );
});
