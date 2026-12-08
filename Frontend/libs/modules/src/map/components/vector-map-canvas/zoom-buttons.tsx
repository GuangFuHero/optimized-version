// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box, type BoxProps } from '@mui/material';
import { Button, designTokens, Icons } from '@rescue-frontend/ui';

import { zoomPillStyle } from '../map-control-styles';

const { color } = designTokens;

const ZOOM_STEP = 1;

interface MapZoomButtonsProps {
  zoom: number;
  minZoom: number;
  maxZoom: number;
  onZoom: (zoom: number) => void;
  className?: string;
  sx?: BoxProps['sx'];
}

/** The + and − buttons of a vector map: a press asks for one step more or less, kept within the limits. */
export function MapZoomButtons({
  zoom,
  minZoom,
  maxZoom,
  onZoom,
  className,
  sx,
}: MapZoomButtonsProps) {
  const zoomBy = (step: number) =>
    onZoom(Math.min(maxZoom, Math.max(minZoom, zoom + step)));

  return (
    <Box
      className={className}
      sx={[
        {
          display: 'flex',
          flexDirection: 'column',
          bgcolor: color.bg.neutral.default,
          ...zoomPillStyle,
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Button
        iconOnly
        variant="ghost"
        aria-label="放大"
        title="放大"
        disabled={zoom >= maxZoom}
        onClick={() => zoomBy(ZOOM_STEP)}
      >
        <Icons.plus />
      </Button>
      <Button
        iconOnly
        variant="ghost"
        aria-label="縮小"
        title="縮小"
        disabled={zoom <= minZoom}
        onClick={() => zoomBy(-ZOOM_STEP)}
      >
        <Icons.minus />
      </Button>
    </Box>
  );
}
