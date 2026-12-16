// SPDX-License-Identifier: GPL-3.0-only
'use client';

import {
  adminMapStationsQuery,
  adminMapTicketsQuery,
} from '@rescue-frontend/data-access/admin';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand';

import { isTicketClosed } from '../../ticket/admin/ticket-board/model/ticket-marker';
import type { RescueMapMarkerItem } from '../types';
import {
  dedupeMarkersById,
  mapStationToMarker,
  mapTicketToMarker,
  toBoundsInput,
} from '../markers';
import type { MapViewportStore } from '../viewport-store';

export { ADMIN_MAP_LIVE_QUERY_LIMIT } from '@rescue-frontend/data-access/admin';

/**
 * How a marker is drawn on the 互助地圖 (prototype `map-canvas.jsx`): a ticket is a dot, a station a
 * dark square with its type's icon. The vector map reads the shape and `dimmed` from it.
 */
export function toAdminMapPin(
  marker: RescueMapMarkerItem,
): RescueMapMarkerItem {
  if (marker.detailType === 'station') {
    return {
      ...marker,
      pin: { shape: 'station' },
    };
  }

  return {
    ...marker,
    pin: {
      shape: 'dot',
      dimmed: isTicketClosed({ status: marker.ticketMeta?.status }),
    },
  };
}

/** Each source can fail or refetch without hiding the other source's pins. */
export function useAdminMapLiveMarkers(viewportStore: MapViewportStore) {
  const viewport = useStore(viewportStore);
  const bounds = toBoundsInput(viewport);
  const tickets = useQuery({
    ...adminMapTicketsQuery(bounds, viewport.position?.zoom),
    placeholderData: keepPreviousData,
    select: ({ tickets }) =>
      tickets.items.flatMap((ticket) => {
        const marker = mapTicketToMarker(ticket);
        return marker
          ? [
              toAdminMapPin({
                ...marker,
                ticketMeta: {
                  ...marker.ticketMeta,
                  responsibleTeams: ticket.responsibleTeams,
                },
              }),
            ]
          : [];
      }),
  });
  const stations = useQuery({
    ...adminMapStationsQuery(bounds),
    placeholderData: keepPreviousData,
    select: ({ stations }) =>
      stations.items.flatMap((station) => {
        const marker = mapStationToMarker(station);
        return marker ? [toAdminMapPin(marker)] : [];
      }),
  });

  return {
    markers: dedupeMarkersById([
      ...(tickets.data ?? []),
      ...(stations.data ?? []),
    ]),
    ticketReadFailed: tickets.isError,
    stationReadFailed: stations.isError,
  };
}
