// SPDX-License-Identifier: GPL-3.0-only
import { designTokens } from '@rescue-frontend/ui';

const { color, radius, shadow } = designTokens;

/** How far from the map's edge the controls in its corners sit, in px: Leaflet's own margin. */
export const CONTROL_MARGIN = 10;

/** The scale line: a pill-cornered tab in the data type's tone, with a thick top edge. */
export const scaleLineStyle = (ticketTone: boolean) => ({
  padding: '2px 8px',
  // Map furniture stays off the display scale, in raw px: `site.css` pins Leaflet's scale line,
  // attribution and tooltip the same way, and this style is shared with the vector canvas. It is
  // not content to be read at arm's length.
  fontSize: designTokens.typography.fontSize[11],
  fontWeight: 700,
  color: color.fg.neutral.default,
  lineHeight: '16px',
  background: ticketTone ? color.bg.primary.subtle : color.bg.secondary.subtle,
  backdropFilter: 'blur(6px)',
  border: 'none',
  borderTop: `5px solid ${
    ticketTone ? color.bg.primary.default : color.brand.secondary.default
  }`,
  borderRadius: `0 0 ${radius.md}px ${radius.md}px`,
  boxShadow: shadow.sm,
});

/** A column of two 44px buttons in one pill, as the map's other controls. */
export const zoomPillStyle = {
  border: 'none',
  borderRadius: `${radius.full}px`,
  overflow: 'hidden',
  boxShadow: shadow.md,
} as const;
