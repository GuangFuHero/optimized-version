// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { useEventCallback } from 'usehooks-ts';

import { CircleAlert, LocateFixed, Move, MapPin } from 'lucide-react';

import { Box, Stack, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  Button,
  Callout,
  designTokens,
  displayTextSize,
} from '@rescue-frontend/ui';

import { NO_WEBGL2_WORDING } from '../vector-map-canvas/webgl2';
import { useEventMapView } from '../../hooks/use-event-map-view';
import { shouldAutoLocate } from './auto-locate';
import type { PickedPoint } from './types';
import { useMapless } from './use-mapless';

export type { PickedPoint };
export { useMapless };

const { color, radius, shadow } = designTokens;

const VectorLocationPickerCanvas = dynamic(
  () =>
    import('./vector-location-picker-canvas').then(
      (module) => module.VectorLocationPickerCanvas,
    ),
  { ssr: false },
);

const SOURCE_LABEL: Record<PickedPoint['source'], string> = {
  seed: '地圖上選的位置',
  gps: '目前定位',
  manual: '手動標記',
  address: '地址的門牌',
};

type LocateStatus = 'idle' | 'locating' | 'error';

interface LocationPickerProps {
  value: PickedPoint | null;
  onChange: (next: PickedPoint) => void;
  invalid?: boolean;
  height?: number;
  /** Ask the device where it is when opened with no point (default). Off for back-office forms. */
  autoLocate?: boolean;
}

/** Pinned over the map's upper left, clear of the shared map's credits line. It takes no taps: the map under it must stay tappable. */
function HintPill({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        position: 'absolute',
        left: 10,
        top: 10,
        zIndex: 500,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        maxWidth: 'calc(100% - 20px)',
        height: 28,
        px: 1.375,
        borderRadius: `${radius.full}px`,
        bgcolor: color.bg.neutral.default,
        boxShadow: shadow.sm,
        color: color.fg.neutral.subtle,
        pointerEvents: 'none',
        '& svg': {
          fontSize: designTokens.iconSize[13],
          color: color.fg.neutral.muted,
          flexShrink: 0,
        },
      }}
    >
      {icon}
      <Typography
        component="span"
        sx={{
          fontSize: displayTextSize[12],
          lineHeight: 1,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {children}
      </Typography>
    </Box>
  );
}

/**
 * Where help is needed, marked on a small map (prototype `LocationPicker`,
 * `Design/前台/js/admin/ticket/tk-locpicker.jsx`). With no point to start from it asks the device
 * once; after that only 用目前定位 asks again and overwrites a point marked by hand.
 */
export function LocationPicker({
  value,
  onChange,
  invalid = false,
  height = 176,
  autoLocate = true,
}: LocationPickerProps) {
  const [status, setStatus] = useState<LocateStatus>('idle');
  const changePoint = useEventCallback(onChange);
  const mountedRef = useRef(true);
  const [initialValue] = useState(value);
  // Read once, on opening, like the initial value.
  const autoLocateRef = useRef(autoLocate);
  const pickedByHandRef = useRef(false);
  const currentSource = useEventCallback(() => value?.source);
  // With no point to open at, the map opens at the event's view, so it waits for it.
  const eventMapView = useEventMapView();
  const mapShown = Boolean(initialValue) || eventMapView.ready;
  // Without WebGL 2 the box says so; 用目前定位 or the form's address gives the point.
  const mapless = useMapless();

  /** `asked`: pressed 用目前定位, which overwrites; the first, automatic look does not. */
  const locate = useCallback(
    (asked: boolean) => {
      if (!('geolocation' in navigator)) {
        setStatus('error');
        return;
      }

      setStatus('locating');
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (!mountedRef.current) {
            return;
          }

          setStatus('idle');

          // A pin placed by hand, or a point the address gave, while the device was still looking stays where it was put.
          if (
            !asked &&
            (pickedByHandRef.current || currentSource() === 'address')
          ) {
            return;
          }

          changePoint({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            source: 'gps',
          });
        },
        () => {
          if (mountedRef.current) {
            setStatus('error');
          }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    },
    [changePoint, currentSource],
  );

  useEffect(() => {
    mountedRef.current = true;

    // Opened from a button, there is no point yet: start from where the person is.
    if (
      shouldAutoLocate({
        autoLocate: autoLocateRef.current,
        hasInitialValue: Boolean(initialValue),
      })
    ) {
      locate(false);
    }

    return () => {
      mountedRef.current = false;
    };
  }, [initialValue, locate]);

  const handlePick = useCallback(
    (point: { lat: number; lng: number }) => {
      pickedByHandRef.current = true;
      // Marked by hand, the point no longer waits on the device: what failed no longer matters.
      setStatus((current) => (current === 'error' ? 'idle' : current));
      changePoint({ ...point, source: 'manual' });
    },
    [changePoint],
  );

  return (
    <Stack spacing={1.25}>
      <Box
        sx={{
          position: 'relative',
          height,
          borderRadius: `${radius.md}px`,
          overflow: 'hidden',
          border: `${invalid ? 1.5 : 1}px solid ${invalid ? color.bg.danger.default : color.border.default}`,
          bgcolor: color.bg.neutral.sunken,
        }}
      >
        {mapless ? (
          <Box
            sx={{ display: 'grid', placeItems: 'center', height: '100%', p: 2 }}
          >
            <Callout tone="warning">{NO_WEBGL2_WORDING.message}</Callout>
          </Box>
        ) : mapShown ? (
          <VectorLocationPickerCanvas
            value={value}
            onPick={handlePick}
            startView={eventMapView.view}
          />
        ) : null}
        {/* Said while there is a pin too: that it drags is otherwise told nowhere (designer, a004385).
            Until the map is there, there is nothing to tap or drag, so only the locating line shows. */}
        {mapless ? null : status === 'locating' ? (
          <HintPill icon={<LocateFixed />}>正在取得目前定位…</HintPill>
        ) : !mapShown ? null : value ? (
          <HintPill icon={<Move />}>
            可拖曳大頭針微調，或點地圖其他位置
          </HintPill>
        ) : (
          <HintPill icon={<MapPin />}>點地圖任一處放置大頭針</HintPill>
        )}
      </Box>

      <Stack
        direction="row"
        sx={{ alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}
      >
        <Button
          variant="outline"
          size="sm"
          startIcon={
            <Box component={LocateFixed} sx={{ width: 16, height: 16 }} />
          }
          onClick={() => locate(true)}
          disabled={status === 'locating'}
        >
          {status === 'locating' ? '定位中…' : '用目前定位'}
        </Button>
        <Typography
          sx={{
            minWidth: 0,
            color: value ? color.fg.neutral.subtle : color.fg.neutral.muted,
            fontSize: displayTextSize[12],
            lineHeight: 1.5,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {value
            ? `座標 ${value.lat.toFixed(5)}, ${value.lng.toFixed(5)} · ${SOURCE_LABEL[value.source]}`
            : '尚未標記地標'}
        </Typography>
      </Stack>

      {status === 'error' && !(mapless && value) ? (
        <Stack
          direction="row"
          sx={{ alignItems: 'center', gap: 0.75, color: color.fg.danger }}
        >
          <Box component={CircleAlert} sx={{ width: 14, height: 14 }} />
          <Typography sx={{ fontSize: displayTextSize[12], lineHeight: 1.5 }}>
            {mapless
              ? '拿不到定位，請改填地址'
              : '拿不到定位，請在地圖上點一下'}
          </Typography>
        </Stack>
      ) : null}
    </Stack>
  );
}
