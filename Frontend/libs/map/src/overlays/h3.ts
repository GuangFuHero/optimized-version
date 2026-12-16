// SPDX-License-Identifier: GPL-3.0-only
import type { SceneItem } from './scene.ts';

/** A ticket: a teardrop of the ticket kind. */
export const isTicket = (item: SceneItem) =>
  item.component.startsWith('teardrop-ticket');

/** How a ticket glows: only a waiting ticket does (the app's "urgent": not in progress, and a priority other than low or medium), by its priority. */
export const GLOW_LEVELS = ['critical', 'high'] as const;
export type GlowLevel = (typeof GLOW_LEVELS)[number];
export const glowLevel = (
  item: Pick<SceneItem, 'component' | 'priority' | 'dimmed'>,
): GlowLevel | undefined =>
  item.component === 'teardrop-ticket-urgent' &&
  !item.dimmed &&
  (item.priority === 'critical' || item.priority === 'high')
    ? item.priority
    : undefined;
