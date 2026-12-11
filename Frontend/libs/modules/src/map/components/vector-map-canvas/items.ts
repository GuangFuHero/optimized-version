// SPDX-License-Identifier: GPL-3.0-only
import type { SceneItem } from '@rescue-frontend/map';

import {
  areaLabelOpensPopup,
  areaLabelText,
  areaPopupLines,
} from '../../areas';
import {
  getBuildingMarkers,
  getPinnedMarkers,
  locationCellBoundary,
} from '../../location-cells';
import type {
  RescueMapArea,
  RescueMapLocationCell,
  RescueMapMarkerItem,
  RescueMapPublicZone,
} from '../../types';
import { shownBuildingTickets } from '../map-marker/create-map-marker-icon';

const lngLat = ([lat, lng]: [number, number]): [number, number] => [lng, lat];

function markerItem(marker: RescueMapMarkerItem): SceneItem {
  const base = {
    id: marker.id,
    position: lngLat(marker.position),
    label: marker.title,
  };
  if (marker.building) {
    return {
      ...base,
      component: 'teardrop-building',
      tickets: shownBuildingTickets(marker),
    };
  }
  if (marker.detailType === 'station') {
    return {
      ...base,
      component: 'teardrop-station',
      stationType: marker.stationMeta?.type ?? undefined,
      dimmed: marker.pin?.dimmed,
    };
  }
  return {
    ...base,
    component:
      marker.variant === 'urgent-ticket'
        ? 'teardrop-ticket-urgent'
        : 'teardrop-ticket-in-progress',
    taskType: marker.ticketMeta?.taskType ?? undefined,
    priority: marker.ticketMeta?.priority ?? undefined,
    dimmed: marker.pin?.dimmed,
  };
}

/** A guest's cell: the hexagon its tickets are somewhere in, never a pin, which would read as the exact spot. */
const cellItem = (cell: RescueMapLocationCell): SceneItem => ({
  id: cell.id,
  component: cell.variant === 'urgent-ticket' ? 'cell-urgent' : 'cell',
  position: lngLat(cell.position),
  polygon: locationCellBoundary(cell.cell).map(lngLat),
  tickets: cell.count,
});

/** One item for each polygon of an area (its outer ring); the first carries the label and the popup, as the Leaflet map labels an area once. */
function areaItems(
  area: RescueMapArea | RescueMapPublicZone,
  component: SceneItem['component'],
): SceneItem[] {
  return area.polygons.map((rings, n) => {
    const polygon = rings[0].map(lngLat);
    const xs = polygon.map(([x]) => x);
    const ys = polygon.map(([, y]) => y);
    return {
      id: `${area.id}#${n}`,
      component,
      position: [
        (Math.min(...xs) + Math.max(...xs)) / 2,
        (Math.min(...ys) + Math.max(...ys)) / 2,
      ],
      label: n === 0 ? areaLabelText(area) : undefined,
      polygon,
      holes: rings.slice(1).map((ring) => ring.map(lngLat)),
      popup:
        n === 0 && areaLabelOpensPopup(area) ? areaPopupLines(area) : undefined,
    };
  });
}

/** What the vector map draws for the controller's markers and areas and the guest's cells. */
export function toSceneItems({
  markers,
  closureAreas,
  publicZones,
  locationCells,
}: {
  markers: readonly RescueMapMarkerItem[];
  closureAreas: readonly RescueMapArea[];
  publicZones: readonly RescueMapPublicZone[];
  locationCells: readonly RescueMapLocationCell[];
}): SceneItem[] {
  return [
    ...[...getPinnedMarkers(markers), ...getBuildingMarkers(markers)].map(
      markerItem,
    ),
    ...locationCells.map(cellItem),
    ...closureAreas.flatMap((area) => areaItems(area, 'area-hazard')),
    ...publicZones.flatMap((zone) =>
      areaItems(
        zone,
        zone.kind === 'team_zone'
          ? 'area-team'
          : zone.isPublic === false
            ? 'area-mark-hidden'
            : 'area-mark',
      ),
    ),
  ];
}
