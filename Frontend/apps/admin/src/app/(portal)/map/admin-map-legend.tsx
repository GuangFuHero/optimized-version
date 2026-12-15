// SPDX-License-Identifier: GPL-3.0-only
import { Box, Stack, Typography } from '@mui/material';
import type { ComponentProps } from 'react';
import { MapPin } from 'lucide-react';

import { LegendSwatch } from '@rescue-frontend/modules';

import { AreaSwatch } from './area-swatch';
import { designTokens } from '@rescue-frontend/ui';

const { color, radius, shadow, typography } = designTokens;

/** What the vector map draws for a ticket: a waiting one glows by its priority, a taken one is outlined, a finished one is faded. */
const TICKET_ROWS: {
  label: string;
  swatch: ComponentProps<typeof LegendSwatch>;
}[] = [
  {
    label: '生命危急',
    swatch: { kind: 'drop', look: 'filled', glow: 'critical' },
  },
  { label: '緊急', swatch: { kind: 'drop', look: 'filled', glow: 'high' } },
  { label: '處理中、一般、低', swatch: { kind: 'drop', look: 'outlined' } },
  { label: '已完成', swatch: { kind: 'drop', look: 'faded' } },
];

/**
 * What the pins on 互助地圖 mean: a ticket's priority and state, a resource station, and the stripes
 * of a 危險區, the only stripes on the map. The vector map draws them as this says.
 */
export function AdminMapLegend() {
  return (
    <Stack
      spacing={0.75}
      sx={{
        px: 1.5,
        py: 1.25,
        borderRadius: `${radius.md}px`,
        bgcolor: color.bg.neutral.subtle,
        boxShadow: shadow.md,
      }}
    >
      <Typography
        sx={{
          ...typography.label[300],
          fontWeight: 700,
          letterSpacing: '.04em',
          color: color.fg.neutral.muted,
        }}
      >
        任務單
      </Typography>
      {TICKET_ROWS.map(({ label, swatch }) => (
        <Stack
          key={label}
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center' }}
        >
          <LegendSwatch {...swatch} />
          <Typography sx={{ ...typography.label[300], whiteSpace: 'nowrap' }}>
            {label}
          </Typography>
        </Stack>
      ))}
      <Box sx={{ height: '1px', my: 0.25, bgcolor: color.border.default }} />
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <LegendSwatch kind="station" icon={MapPin} />
        <Typography sx={{ ...typography.label[300], whiteSpace: 'nowrap' }}>
          資源站點
        </Typography>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <AreaSwatch kind="hazardous_zone" size={13} />
        <Typography sx={{ ...typography.label[300], whiteSpace: 'nowrap' }}>
          危險區
        </Typography>
      </Stack>
    </Stack>
  );
}
