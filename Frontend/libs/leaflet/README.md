# @rescue-frontend/leaflet

Leaflet maps in React: a map container, a tile layer, a point picker, and the undoable save queue the area editor uses. The package manages Leaflet layers, gestures, and cleanup. Use your own tiles, styling, and API for undoable saves.

## Use in the workspace

This is a private pnpm workspace package. Add it to the consuming package's dependencies, then run `pnpm install` from `Frontend`.

```json
{
  "dependencies": {
    "@rescue-frontend/leaflet": "workspace:*"
  }
}
```

## First map

Import Leaflet's stylesheet once and give `MapContainer` a height.

```tsx
'use client';

import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer } from '@rescue-frontend/leaflet';

export function FirstMap() {
  return (
    <MapContainer center={[23.89, 121]} zoom={13} style={{ height: 420 }}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" options={{ attribution: '© OpenStreetMap contributors' }} />
    </MapContainer>
  );
}
```

## Components

- `MapContainer` reads `center`, `zoom`, and Leaflet `options` when it creates the map. It forwards ordinary `div` attributes and keeps the map sized to that element. Descendants render when the map is ready. Call `useMap()` inside a descendant for native Leaflet methods such as `flyTo` and `fitBounds`. Hiding the map with React `Activity` releases it. Showing it again opens at the initial view.
- `TileLayer` reads its options when it mounts or its URL changes. Change its React `key` to replace it with different options for the same URL.
- `PointPicker` reports map clicks and completed pin drags through `onPick`. Pass the chosen `{ lat, lng }` back as `point`.

## Save edits with undo

Keep local drawing state in the editor. Call `save` when the user presses Save and use `pending[id]` to show the proposed edit over the last server response. The hook waits five seconds by default, lets the user undo the queued write, and holds the proposal until your request settles.

```tsx
'use client';

import { useState } from 'react';
import { useEditSync, type HeldEdit } from '@rescue-frontend/leaflet/edit-sync';
import { polygonSelfIntersects, toGeoJsonPolygon, type PolygonVertex } from '@rescue-frontend/leaflet/geometry';

function SaveBoundary({ id, points }: { id: string; points: PolygonVertex[] }) {
  const { pending, save } = useEditSync<PolygonVertex[]>();
  const [held, setHeld] = useState<HeldEdit | null>(null);
  const [error, setError] = useState('');
  const canSave = !pending[id] && points.length >= 3 && !polygonSelfIntersects(points);

  const saveBoundary = () => {
    setError('');
    setHeld(
      save(id, points, {
        persist: async ({ keepalive }) => {
          setHeld(null);
          const response = await fetch(`/api/areas/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(toGeoJsonPolygon(points)),
            keepalive,
          });
          if (!response.ok) throw new Error('Could not save the boundary.');
        },
        onError: () => setError('Could not confirm the save. Check the current boundary.'),
      }),
    );
  };

  return (
    <>
      <button onClick={saveBoundary} disabled={!canSave}>
        Save boundary
      </button>
      {held && (
        <button
          onClick={() => {
            if (held.undo()) setHeld(null);
          }}
        >
          Undo save
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
```

Use one queue per save scope. Mount it above a map route to keep pending writes through navigation inside the app. Ordinary page exit attempts to send waiting writes with `keepalive`. Call `cancelWaiting()` when starting an account switch so requests already sent can still report their results. Call `reset()` when the old account's save scope ends to discard its queued edits and ignore late results. Keep cache refresh inside `persist` if the pending edit should stay on screen until fresh server data arrives.

The queue reads `undoMs` when it first mounts. Supply your own endpoint for the example's PUT request.

## Server rendering

The React entry point can render an empty container on the server. Leaflet loads in the browser. In Next.js, put interactive map state in a Client Component and import Leaflet's CSS with your global styles. The `/geometry` entry point also works in Node. Geometry helpers cover outline validation, GeoJSON conversion, bounds, and point containment in polygons with holes.
