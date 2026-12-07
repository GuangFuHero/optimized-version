# @rescue-frontend/map

deck.gl and tangram.gl vector map components shared by the public site and the admin. Its stories live in `libs/ui`'s Storybook.

## Usage

```tsx
import { VectorMap } from '@rescue-frontend/map';

<VectorMap
  basemap="light" // 'light' | 'dark' | 'satellite'
  contours // on by default
  creditsHref="/credits"
  initialViewState={{ longitude: 121.4099, latitude: 23.6446, zoom: 14 }} // the map jumps to new values
  items={items} // SceneItem[]: tickets, stations, buildings and areas
  selectedId={selectedId}
  onSelect={setSelectedId} // the clicked item's id, or null
  onMapClick={([longitude, latitude]) => {}} // a click that hits no item or cluster, inside an area too
  onViewChange={({ longitude, latitude, zoom, bounds }) => {}} // the user moved the map
  minZoom={8}
  maxZoom={18}
  clusterAppearance="gradient" // or 'solid', the admin's flat disc
  threeD // draws the terrain and 3D buildings and allows tilting; off by default
  guestView // the tickets are a guest's, already at their cell's centre; off by default
/>;
```

The map fills its parent, so give the parent a size. It requests the tiles and the satellite credit (`/api/v1/map/...`) from the page's own origin and ships its sprites with the package.

## Storybook fixtures

`fixtures/` holds the tiles the stories request at their Guangfu views, recorded from the backend and served by Storybook at the same paths. Only the vector tiles and the satellite credit are recorded, so the satellite photo and the 3D terrain do not draw in Storybook.
