// SPDX-License-Identifier: GPL-3.0-only
import type { RescueMapMarkerItem } from '../../../../map/types';
import { STATION_TYPE_OPTIONS } from '../../../type-options';
import type { StationRow } from './station-row';

/** Types present in `rows`, in the type list's order, then any unknown ones. */
export function getPresentStationTypes(
  rows: readonly StationRow[],
): { type: string; label: string }[] {
  const present = new globalThis.Map<string, string>();
  rows.forEach((row) => {
    if (row.position && !present.has(row.type)) {
      present.set(row.type, row.typeLabel);
    }
  });
  const order = STATION_TYPE_OPTIONS.map((option) => option.value as string);
  const rank = (type: string) => {
    const index = order.indexOf(type);
    return index === -1 ? order.length : index;
  };
  return [...present]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([type, label]) => ({ type, label }));
}

/** Only `active` counts as open; a closed station's pin is faded. */
export function isStationClosed(row: StationRow): boolean {
  return row.operationalStatus !== 'active';
}

/** A map marker for a station, or null when the station has no point. */
export function toStationMarker(
  row: StationRow,
  selected = false,
): RescueMapMarkerItem | null {
  if (!row.position) return null;
  const subtitle = [row.typeLabel, row.area].filter(Boolean).join(' · ');
  return {
    id: row.uuid,
    title: row.name,
    subtitle,
    position: row.position,
    label: row.typeLabel,
    variant: 'resource-station',
    detailType: 'station',
    stationMeta: row.raw,
    pin: {
      dimmed: isStationClosed(row),
      selected,
    },
  };
}
