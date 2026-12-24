// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Frame } from 'lucide-react';

import { Stack, Typography } from '@mui/material';
import { useCallback, useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { toast } from 'sonner';

import { useUpdateProjectSettings } from '@rescue-frontend/data-access/admin';
import { Button, designTokens } from '@rescue-frontend/ui';

import {
  MapViewPicker,
  type MapBounds,
  type MapViewPickerRequest,
} from '../../map/components/map-view-picker';
import {
  initialMapView,
  mapBoundsBody,
  mapBoundsFromMap,
  sameMapBounds,
  type MapBoundsValue,
} from './map-view';
import { NeedsNameHint, SettingsRow } from './settings-layout';

const { color, typography } = designTokens;
type MapBoundsDraft = { current: MapBoundsValue | null };
const EMPTY_MAP_BOUNDS: MapBoundsDraft = { current: null };

/**
 * The range the map tiles are served for: set by dragging and zooming a small map until it shows
 * exactly that range, and clearing it leaves the deployment's range. Saves on its own, like 地圖預設位置.
 */
export function MapBoundsRow({
  saved,
  canEdit,
  needsName,
}: {
  saved: MapBoundsValue | null;
  canEdit: boolean;
  /** No settings row yet: the first save must carry the name, so this waits for it. */
  needsName: boolean;
}) {
  const [initial] = useState(() => initialMapView(null));
  const form = useForm({
    defaultValues: EMPTY_MAP_BOUNDS,
    onSubmit: (): void => save(),
  });
  const current = useStore(form.store, (state) => state.values.current);
  const [request, setRequest] = useState<MapViewPickerRequest | null>(null);
  const update = useUpdateProjectSettings();
  const same = sameMapBounds(saved, current);

  const handleMove = useCallback(
    (_view: unknown, box: MapBounds) =>
      form.setFieldValue('current', mapBoundsFromMap(box)),
    [form],
  );

  const save = () => {
    if (!current || same) return;
    update.mutate(
      { body: mapBoundsBody(current) },
      { onSuccess: () => toast.success('已設成地圖範圍') },
    );
  };

  // Cleared, the small map goes back to all of Taiwan.
  const clear = () => {
    update.mutate(
      { body: mapBoundsBody(null) },
      {
        onSuccess: () => {
          setRequest({ view: initialMapView(null), id: Date.now() });
          toast.success('已清除地圖範圍，改用部署設定的範圍');
        },
      },
    );
  };

  return (
    <SettingsRow
      label="地圖範圍"
      help="只提供這個範圍內的地圖圖磚。沒設定時用部署設定的範圍（預設涵蓋臺灣、澎湖、金門、馬祖）。"
    >
      <Stack sx={{ gap: '10px' }}>
        <Typography
          sx={{
            ...typography.body[400],
            color: saved ? color.fg.neutral.default : color.fg.warning,
          }}
        >
          {saved ? '已設定。' : '還沒設定 —— 用部署設定的範圍。'}
        </Typography>
        <MapViewPicker
          label="地圖範圍"
          initial={initial}
          editable={canEdit}
          onMove={handleMove}
          request={request}
          bounds={
            saved
              ? [saved.west, saved.south, saved.east, saved.north]
              : undefined
          }
          wholeZoom={false}
          centreRing={false}
        />
        {canEdit ? (
          <Stack
            direction="row"
            sx={{ alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}
          >
            <Typography
              sx={{
                ...typography.body[300],
                color: color.fg.neutral.muted,
                mr: 'auto',
              }}
            >
              拖曳、縮放地圖，讓要提供地圖的範圍剛好填滿畫面，再按「設成地圖範圍」。
            </Typography>
            {saved ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={update.isPending}
                onClick={clear}
              >
                清除
              </Button>
            ) : null}
            <Button
              size="sm"
              startIcon={<Frame size={14} />}
              disabled={!current || same || needsName || update.isPending}
              onClick={() => void form.handleSubmit()}
            >
              設成地圖範圍
            </Button>
          </Stack>
        ) : null}
        {canEdit && needsName ? <NeedsNameHint /> : null}
      </Stack>
    </SettingsRow>
  );
}
