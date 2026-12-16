# @rescue-frontend/map

deck.gl and tangram.gl vector map components shared by the public site and the admin. Its stories live in `libs/ui`'s Storybook.

## Usage

```tsx
import { VectorMap } from '@rescue-frontend/map';

<VectorMap
  basemap="light" // 'light' | 'dark' | 'satellite'
  contours // on by default
  creditsHref="/credits"
  compactCredits // the phone's short credits line at every width; off by default
  workerBaseUrl="/map-workers" // a folder on the page's own site holding `mvt-worker.js` and `terrain-worker.js`; unset, loaders.gl's default host
  initialViewState={{ longitude: 121.4099, latitude: 23.6446, zoom: 14, transitionMs: 500 }} // the map jumps to new values; with `transitionMs` it flies there over that many ms
  items={items} // SceneItem[]: tickets, stations, buildings and areas; an area's `popup` lines open from its label
  selectedId={selectedId}
  onSelect={setSelectedId} // the clicked item's id, or null
  onMapClick={([longitude, latitude]) => {}} // a click that hits no item or cluster, inside an area too
  onViewChange={({ longitude, latitude, zoom, width, height, bounds }) => {}} // the first view, then every move and size change, the page's asked moves included
  draftPoint={[121.4099, 23.6446]} // a picked point, drawn as a crosshair that can be dragged; null or none draws nothing
  onDraftPointChange={(point) => {}} // the new [longitude, latitude] after a drag, or null when the map moves
  draftPointAction={<button>確定</button>} // floats above the crosshair
  minZoom={8}
  maxZoom={18}
  clusterAppearance="gradient" // or 'solid', the admin's flat disc
  clusterMaxZoom={16} // the deepest zoom at which points cluster; past it every point stands alone
  cursor="crosshair" // the cursor over the map; unset, deck.gl's own
  doubleClickZoom={false} // on by default; off, a double-click is two clicks
  drawArea={{ points, invalid, onChange, onFinish }} // an outline being drawn: its corners, and whether it crosses itself; with `onChange`, each click adds a corner
  editArea={{ points, invalid, onChange }} // an outline being changed: a handle on each corner to drag or click away, and a 「+」 on each edge to add one
  threeD // draws the terrain and 3D buildings and allows tilting; off by default
  guestView // the tickets are a guest's, already at their cell's centre; off by default
/>;
```

`fitBounds(size, [west, south, east, north], { padding, maxZoom })` is also exported: it returns the `{ longitude, latitude, zoom }` that fits a box on a map of that size.

A tap on a cluster zooms to fit its members; one that would still be a single cluster at `maxZoom` spreads its members round its point instead (not in the guest view), and `onSelect` gets a tapped pin's id.

The map fills its parent, so give the parent a size. It requests the tiles and the satellite credit (`/api/v1/map/...`) from the page's own origin and ships its sprites with the package.

## Storybook fixtures

`fixtures/` holds the tiles the stories request at their Guangfu views, recorded from the backend and served by Storybook at the same paths. Only the vector tiles and the satellite credit are recorded, so the satellite photo and the 3D terrain do not draw in Storybook.
