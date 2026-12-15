// SPDX-License-Identifier: GPL-3.0-only
import { Box } from '@mui/material';
import { designTokens } from '@rescue-frontend/ui';
import type { LucideIcon } from 'lucide-react';

const { color, radius, typography } = designTokens;

/** The glow of a drop is the nearest tokens to the vector map's: red, and amber. */
const GLOW = {
  critical: color.bg.danger.default,
  high: color.bg.warning.default,
};

const SQUARE = {
  station: { size: 14, fill: color.brand.secondary.default },
  space: { size: 15, fill: color.bg.map.shelterStation },
};

type LegendSwatchProps =
  | {
      kind: 'drop';
      /** Filled for a ticket that waits for people, outlined for one that is taken, faded for a finished one. */
      look: 'filled' | 'outlined' | 'faded';
      glow?: keyof typeof GLOW;
    }
  | { kind: 'station'; icon: LucideIcon }
  | { kind: 'space'; count: number };

/** What a pin on the vector map looks like, drawn small for a legend. */
export function LegendSwatch(props: LegendSwatchProps) {
  if (props.kind === 'drop') {
    const { look, glow } = props;
    return (
      <Box
        component="span"
        data-swatch={look}
        sx={{
          width: 13,
          height: 13,
          flexShrink: 0,
          borderRadius: '50% 50% 50% 0',
          transform: 'rotate(-45deg)',
          boxSizing: 'border-box',
          border: `2px solid ${color.brand.primary.default}`,
          bgcolor:
            look === 'outlined'
              ? color.bg.neutral.default
              : color.brand.primary.default,
          opacity: look === 'faded' ? 0.5 : undefined,
          boxShadow: glow ? `0 0 6px 2px ${GLOW[glow]}` : undefined,
        }}
      />
    );
  }
  const { size, fill } = SQUARE[props.kind];
  return (
    <Box
      component="span"
      data-swatch={props.kind}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: `${radius.sm}px`,
        bgcolor: fill,
        color: color.fg.inverse,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...typography.label[300],
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {props.kind === 'station' ? (
        <Box component={props.icon} sx={{ width: 9, height: 9 }} />
      ) : (
        props.count
      )}
    </Box>
  );
}
