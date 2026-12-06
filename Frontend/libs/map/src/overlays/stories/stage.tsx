// SPDX-License-Identifier: GPL-3.0-only
import { MapView, WebMercatorViewport } from '@deck.gl/core';
import { TextLayer } from '@deck.gl/layers';
import DeckGL from '@deck.gl/react';
import { Box } from '@mui/material';
import { designTokens } from '@rescue-frontend/ui';
import { useMemo } from 'react';

import { VectorMap } from '../../vector-map.tsx';
import type { Basemap } from '../../styles.ts';
import { withGlowPhase } from '../glow.ts';
import { BUNDLED_STYLE, createOverlayLayers, withBasemap } from '../index.ts';
import {
  SAMPLE_SIZE,
  SAMPLE_VIEW,
  sampleProjector,
  type At,
  type SampleData,
} from '../samples.ts';
import { OverlayTooltip } from '../Tooltip.tsx';
import { findTip } from '../tooltip.ts';
import { useGlowPhase } from '../useGlowPhase.ts';
import { useTooltip } from '../useTooltip.tsx';

const { typography } = designTokens;
const view = new MapView({ id: 'stage' });

interface Props {
  basemap: Basemap;
  data: (at: At) => SampleData;
  /** Where the component is used and what decides its look. */
  description: string;
}

/** The samples drawn by the shared code in a deck over the live map, both held at the same fixed view. */
export function Stage({ basemap, data, description }: Props) {
  const style = useMemo(() => withBasemap(BUNDLED_STYLE, basemap), [basemap]);
  const sample = useMemo(() => data(sampleProjector()), [data]);
  const glowPhase = useGlowPhase(style);
  const built = useMemo(
    () => [
      ...createOverlayLayers(sample, style),
      // The caption under each sample names its state; the stories draw them, the app does not.
      new TextLayer({
        id: 'captions',
        data: sample.captions ?? [],
        getPosition: (c) => c.position,
        getText: (c) => c.text,
        getSize: 11,
        getColor: [51, 65, 85],
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'top',
        fontFamily: style.font.family,
        characterSet: 'auto',
        background: true,
        getBackgroundColor: [255, 255, 255, 215],
        backgroundPadding: [4, 2],
      }),
    ],
    [sample, style],
  );
  const layers = useMemo(
    () => withGlowPhase(built, style, glowPhase),
    [built, style, glowPhase],
  );
  const viewport = useMemo(
    () => new WebMercatorViewport({ ...SAMPLE_VIEW, ...SAMPLE_SIZE }),
    [],
  );
  const tooltip = useTooltip({
    data: sample,
    style,
    project: (position) => viewport.project(position),
  });
  return (
    <Box>
      <Box
        data-stage
        sx={{
          position: 'relative',
          ...SAMPLE_SIZE,
        }}
      >
        <VectorMap
          basemap={basemap}
          creditsHref="#"
          initialViewState={SAMPLE_VIEW}
        />
        <DeckGL
          views={view}
          viewState={{ ...SAMPLE_VIEW }}
          controller={false}
          layers={layers}
          style={{ position: 'absolute', inset: '0' }}
          onHover={tooltip.onHover}
          onClick={tooltip.onClick}
        />
        {tooltip.element}
        {(sample.tipKeys ?? []).map((key) => {
          // The tooltips a story shows all the time, to name the hover state.
          const shown = findTip(sample, key, style);
          const xy = shown && viewport.project(shown.position);
          return shown && xy ? (
            <OverlayTooltip
              key={key}
              tip={shown.tip}
              x={xy[0]}
              y={xy[1] - shown.lift}
              style={style}
            />
          ) : null;
        })}
      </Box>
      <Box
        data-description
        sx={{
          ...typography.body[400],
          maxWidth: SAMPLE_SIZE.width,
          whiteSpace: 'pre-line',
        }}
      >
        {description}
      </Box>
    </Box>
  );
}
