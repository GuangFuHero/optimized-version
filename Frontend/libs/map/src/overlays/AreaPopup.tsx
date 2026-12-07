// SPDX-License-Identifier: GPL-3.0-only
import { Box, IconButton } from '@mui/material';
import { designTokens, displayTextSize, Icons } from '@rescue-frontend/ui';
import { useEffect } from 'react';

import type { OverlayStyle } from './style.ts';

const { color } = designTokens;
const CloseIcon = Icons.close;

/** An area's lines (its name first, then teams and note) in the tooltip's box at a point of the map, wrapped at `tooltip.maxWidth`, with a button and Escape to close it. The lines are text, never HTML. */
export function AreaPopup({
  lines,
  x,
  y,
  style,
  onClose,
}: {
  lines: string[];
  x: number;
  y: number;
  style: OverlayStyle;
  onClose(): void;
}) {
  const t = style.tooltip;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Box
      data-area-popup
      sx={{
        position: 'absolute',
        left: x,
        top: y,
        transform: 'translate(-50%, calc(-100% - 6px))',
        boxSizing: 'border-box',
        maxWidth: t.maxWidth,
        py: `${t.paddingY}px`,
        pl: `${t.paddingX}px`,
        pr: `${t.paddingX + 28}px`,
        background: t.background,
        border: `${t.borderWidth}px solid ${t.border}`,
        borderRadius: `${t.radius}px`,
        boxShadow: t.shadow,
        fontSize: displayTextSize[13],
        lineHeight: 1.5,
        color: t.titleColor,
        overflowWrap: 'anywhere',
        zIndex: 5,
      }}
    >
      {lines.map((line, i) => (
        <Box key={i} sx={i === 0 ? { fontWeight: t.titleWeight } : undefined}>
          {line}
        </Box>
      ))}
      <IconButton
        aria-label="關閉"
        size="small"
        onClick={onClose}
        sx={{
          position: 'absolute',
          top: 2,
          right: 2,
          color: color.fg.neutral.subtle,
        }}
      >
        <CloseIcon />
      </IconButton>
    </Box>
  );
}
