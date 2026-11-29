# map-lab

A prototype for trying a vector basemap in the browser: a PMTiles tile server, deck.gl with tangram.gl on the client, and a sidebar to edit the map style live.

## Run

Two terminals, from `map-lab/`:

```
uv run --project server uvicorn server.main:app --port 18790 --timeout-graceful-shutdown 1   # tile server
cd web && npx pnpm@11.24.0 install && npx pnpm@11.24.0 exec vite   # web app on http://localhost:15790
```

A second instance can run beside the first: set `MAPLAB_API` (the tile server's URL, default `http://localhost:18790`) and `MAPLAB_WEB_PORT` (default `15790`) when starting Vite; `dev:lan` honours both.

Downloaded tiles and glyphs are cached under `data/cache/` (not committed).

The `--timeout-graceful-shutdown 1` lets Ctrl-C stop the server while a browser tab is connected: the tab's event stream (see "Working with the supervisor") would otherwise keep it waiting.

## GlobalBuildingAtlas buildings

The sidebar's "Buildings" switch can draw the 3D buildings from GlobalBuildingAtlas LoD1 (predicted heights) instead of Overture. Build the tiles once, from `map-lab/`:

```
uv run --project server --group pipeline python pipeline/buildings_gba.py
```

It downloads three GeoParquet files from Source Cooperative into `data/raw/gba/` (106 + 149 + 182 MB, about 437 MB; skipped when already there), keeps the buildings of region `TWN` (1,543,496), and writes `data/buildings-gba.pmtiles` (zoom 14, 5,188 tiles, about 28 MB) with DuckDB's spatial extension. After the download it takes about 10 seconds. Until the file exists, the `gba-buildings` tiles answer 502 with that command in the message. Pipeline tests: `uv run --project server --group pipeline pytest pipeline/tests`.

Licence: CC BY-NC 4.0 (non-commercial). Fine for the lab; check it before anything reaches the public site. The footprints are partly from OpenStreetMap. Matsu is not covered: its buildings are in a fourth file that is not downloaded.

## Try it on a phone

Start the tile server as above, but the web app with `dev:lan`:

```
cd web && npx pnpm@11.24.0 dev:lan
```

Find the Mac's address with `ipconfig getifaddr en0` and open `http://<address>:15790` on a phone on the same Wi-Fi. macOS may ask whether to allow incoming connections for node; allow it. Only port 15790 is exposed: the tile server listens on 127.0.0.1 and is reached through Vite's proxy.

Over plain http on a LAN address the page is not a secure context, so the browser offers fewer features; the map draws with WebGL 2 as everywhere. Drag two fingers vertically to tilt and twist them to rotate.

## Working with the supervisor

Everything lives under `data/live/` (not committed):

- `state.json`: what the browser shows, written about a second after the last change. It holds the view, active style, the editor's full text (even unsaved or invalid) with its problems, buildings source, layer visibility, terrain, sample areas, canvas size, device (`phone` at 700 px wide or less, else `desktop`) and whether the editor has unsaved edits. The last tab to change wins.
- `snapshots/<UTC time>-<device>.png` and `.json`: written by the **Share view** button (with an optional note). The PNG is exactly what the map canvas shows, at device resolution; the JSON has the state, the note and the server time. `latest.png` and `latest.json` copy the newest pair.

### The MCP server

`server/mcp_server.py` is a stdio MCP server (the Python `mcp` SDK, in the server project so it shares its `uv` environment) that gives the supervisor these tools through the map-lab server's HTTP API; only `maplab_render` also needs the web app. After the branch is merged, register it once:

```
claude mcp add maplab -- uv run --directory /Users/hsunchao/.herdr/worktrees/optimized-version/exp-map-lab/map-lab --project server python -m server.mcp_server --api http://localhost:18790 --web http://localhost:15790/
```

(`--api` and `--web` also come from `MAPLAB_API` and `MAPLAB_WEB`; `--gpu` renders with the Mac's GPU.) Read-only tools: `maplab_get_state` (what the tab shows; the editor text only when it differs from the saved style), `maplab_list_snapshots`, `maplab_get_snapshot` (the PNG with its note and state), `maplab_list_styles`, `maplab_get_style` and `maplab_render` (a headless picture of any view, style, building source, layer toggles and terrain, from the tab's current state by default; it touches neither the tab nor a style file). Tools that change what HC sees: `maplab_set_layer_property`, `maplab_put_style` and `maplab_undo_style` write a style file, which reaches the open tab (or its "Style changed on disk" banner), and `maplab_goto` moves the map. Writes are validated first, with the sidebar's own validator (`web/scripts/validate-style.ts`), and an invalid style is refused; properties tangram.gl does not draw come back as warnings. The server keeps the file each write replaces under `data/live/style-history/` (HC's Save included), and undo restores them one by one.

`python -m server.check_mcp --api http://localhost:18791 --web http://localhost:15791/` (from `map-lab/`, with one tab open) calls every tool against a running stack and saves the pictures under `data/mcp-check/`.

By hand, from `map-lab/`:

```
cat data/live/state.json
curl -X PUT localhost:18790/live/goto -H 'content-type: application/json' -d '{"zoom": 15, "latitude": 23.98, "longitude": 121.6, "bearing": 0, "pitch": 45}'
cd web && npx pnpm@11.24.0 render ../data/live/latest.json /tmp/out.png
```

`render <state.json> <out.png>` takes `--style <file>` (draw that file instead of the state's editor text), `--width`/`--height` (default: the state's canvas plus the sidebar), `--url` (default `http://localhost:15790/`), `--gpu` (the Mac's GPU instead of SwiftShader), `--page` (save the whole page, readout included, instead of the canvas). It exits non-zero and lists the problems when the editor text is invalid; use `--style` then. It saves only the map canvas and prints the GL renderer it got. Render and screenshot runs cannot reach `/live/*`, so they never overwrite `state.json` or receive `goto`.

`goto` takes zoom 0–22, latitude ±85, longitude ±180, bearing and pitch 0–60, and answers how many browsers received it. Editing `styles/<name>.json` on disk reaches the open browsers too: a tab whose editor has no unsaved edits loads the new text, otherwise it shows a "Style changed on disk" banner (Load / Keep mine).

## 3D terrain

The sidebar's "3D terrain" checkbox lifts the ground: deck.gl's `TerrainLayer` draws the Mapterhorn elevation tiles as a mesh, and the basemap is draped on it, so the hills rise and the 3D buildings stand on the slope they are built on. The slider scales the ground's height from 1× to 3×; building heights stay real. Both apply at once, they are not style edits. With the checkbox off the app draws exactly the flat map, with no terrain layer. The camera orbits the ground under the view centre, whose height is read from the elevation tile there. The checkbox is not in the URL hash.

tangram.gl has no terrain support, so `web/src/terrainLayers.ts` copies the layers it builds with deck.gl's terrain extension added. Known limits:

- Terrain costs frame rate (`pnpm measure-fps` compares it with the flat map). Dashed lines used to make deck.gl redraw the whole draped map every frame, even at rest; they are drawn solid while terrain is on (see "Terrain and line layers").
- Label placement was written for the flat map: with terrain more labels show than on the flat map and neighbours can overlap.
- Elevation tiles stop at zoom 12 (about 38 m a pixel), so slopes look faceted at zoom 15 and deeper.
- The draped map is sampled from a texture, so it is slightly softer than the flat map at a low pitch.

`pnpm screenshot` takes `--terrain` and `--exaggeration` and drives the sidebar like a person would; `render` does the same for a saved state.

## Graphics: WebGL 2 only

map-lab draws with WebGL 2. There is no WebGPU switch; a link with `?gpu=webgpu` (or any other `gpu` parameter) opens the map on WebGL 2 as usual, because nothing reads the parameter. In the headless scripts and the MCP server, `--gpu` means the Mac's real GPU through ANGLE/Metal instead of SwiftShader: that is still WebGL. WebGPU was tried in a spike and dropped; see "Releases and the WebGPU spike".

### Frame rate

`pnpm measure-fps --gpu [--style file] [--terrain on]`: 1280×800, Apple M4 GPU, rotated by dragging for 4 s, sample areas on, three runs per row (the run with the median fps is shown, with the fps spread over the three). The view is Hualien (23.98, 121.60) tilted 60°. The p95 is the frame time that 95% of frames beat; a median of 16.7 ms is the 60 Hz display's refresh, which also caps the rate.

| View | Style | Terrain | Before (deck.gl 10 alpha, tangram.gl master): fps, median, p95 | After (releases): fps, median, p95 |
|---|---|---|---|---|
| zoom 14 | `light` | off | 46.6, 16.7 ms, 33.4 ms | 55.9, 16.7 ms, 17.5 ms |
| zoom 14 | `light` | on | 33.7, 17.2 ms, 66.6 ms | 41.4, 16.7 ms, 50.0 ms |
| zoom 14 | `light-terrain` | off | 56.1, 16.7 ms, 17.6 ms | 57.3, 16.7 ms, 17.4 ms |
| zoom 14 | `light-terrain` | on | 43.8, 16.7 ms, 49.9 ms | 53.7, 16.7 ms, 33.3 ms |
| zoom 12 | `light` | on | 32.3, 16.7 ms, 100.0 ms | 32.0, 16.7 ms, 116.6 ms |
| zoom 12 | `light-terrain` | on | 34.1, 16.7 ms, 100.0 ms | 32.0, 16.7 ms, 116.7 ms |
| zoom 16 | `light` | on | 45.7, 16.7 ms, 50.0 ms | 45.6, 16.7 ms, 33.4 ms |
| zoom 16 | `light-terrain` | on | 44.3, 16.7 ms, 51.0 ms | 46.7, 16.7 ms, 34.3 ms |

Spread of the three runs is under 1 fps except zoom 12 (31.7–40.1 before, 31.9–39.5 after for `light`). With the releases, flat `light` is 9 fps faster and `light-terrain` with terrain 10 fps faster than on the alpha stack, and zoom 12 and 16 are the same.

## Sample areas

The sidebar's **Sample areas (made-up)** checkbox (default on) draws one deck.gl `GeoJsonLayer` of three made-up polygons, one around Guangfu and two around Hualien City, from `web/src/sample-areas.json`. They are test data, not real boundaries: every feature has `sample: true` and a "made-up sample area" note, and the credit line "Sample areas: made-up test data" shows while the layer is on. The checkbox is in the live state (`sampleAreas`) and `render` replays it.

- **Under the labels.** tangram.gl draws its labels as sublayers of `BasemapLayer`, so a separate deck.gl layer would sit over all of them. `web/src/underLabels.ts` subclasses `BasemapLayer` and inserts the layer into the sublayer list just before the first label layer (`MVTLabelLayer`); shapes listed after the first label, if a style has any, still draw over the areas.
- **On terrain** the same layer gets deck.gl's `_TerrainExtension` (draped), like the basemap, so it lies on the ground.

## Terrain and line layers

Benchmark for every number here: `pnpm measure-fps --gpu --terrain on --runs 3 --hash 14/23.98/121.60/0/60` (1280×800, Apple M4 GPU, Hualien at zoom 14 tilted 60°, rotated by dragging, sample areas on, tiles loaded before each run). Each row is the run with the median fps of three; "spread" is the lowest and highest fps of the three. Frame times are multiples of the 16.7 ms refresh of a 60 Hz display, which also caps the rate.

### What costs the frame rate

With terrain on, `light` ran at 15.9 fps (median 66.6 ms, p95 83.3 ms, spread 15.5–17.4); with every line layer removed, 57.8 fps (spread 57.1–57.8). The map has 42 line layers. In the nine Hualien tiles around the view (zoom 14) there are 2,118 road line features (1,757 minor roads, 134 major roads, 91 paths, 22 rail), 18 water and 9 boundary features, 16,700 vertices in all: far too few to matter, so the cost is not geometry.

**Why only with terrain: a redraw loop.** With terrain on and the view at rest, deck.gl drew 432 screen draw calls and 411 offscreen ones (the terrain texture pass, 3 passes) *every frame* (about 18 frames a second with nobody touching the map); with the line layers removed it drew nothing at rest, as the flat map does. The draped layers are drawn into a texture that deck.gl redraws only when one of them asks for a redraw. Eleven line sublayers asked on every frame. The cause is in deck.gl's `PathLayer`: a layer that has dashes keeps its dash offsets in step with the camera (at zoom 12 and up), and with terrain on the screen pass and the texture pass use different cameras, so each pass undoes the other's update and asks for a redraw. Nine layers of `light` have a `line-dasharray` (tunnel casings and roads, rail, both boundaries, bridge roads), and tangram.gl merges neighbouring layers into one sublayer, so the dashes drag the plain minor and service roads into the loop too. Nothing in deck.gl or tangram.gl can switch this off, but our own code can remove the dashes.

Fps of `light` with one group of line layers removed (terrain on):

| Group | Line layers | Fps without it | Share of the 45.6 ms the lines cost |
|---|---|---|---|
| (nothing removed) | 42 | 15.9 | – |
| All line layers | 42 | 57.8 | 100% |
| Road casings (all classes) | 17 | 28.3 | 60% |
| Minor roads | 1 | 13.0 | none (not faster) |
| Service roads and paths | 2 | 11.0 | none |
| Major roads | 1 | 12.0 | none |
| Highways and links | 2 | 16.6 | none |
| Tunnels | 5 | 17.5 | none |
| Bridges | 5 | 17.6 | none |
| Rail | 1 | 16.5 | none |
| Water lines | 2 | 17.5 | none |
| Boundaries | 2 | 16.9 | none |
| Airport and pier | 3 | 16.9 | none |

Removing one road class changes nothing (the run-to-run noise is about ±2 fps) because any remaining dashed layer keeps the loop going; only the casings help, as four of the dashed layers are tunnel casings. There are no highways in the view. This table is why the fix below is about dashes and not about road classes.

### Variants

All rows terrain on, same view, three runs; screenshots in `docs/screenshots/`.

| Variant | Fps (spread) | Median | p95 | Picture |
|---|---|---|---|---|
| `light` before any change | 15.9 (15.5–17.4) | 66.6 ms | 83.3 ms | – |
| a. thin: no paths, service roads, "other" roads | 11.0 (9.4–13.4) | 83.4 ms | 116.7 ms | – (the loop still runs) |
| b. simplify: no casings | 28.3 (28.0–31.0) | 33.3 ms | 65.7 ms | – (the loop still runs) |
| c. dashed lines drawn solid with terrain on (`light`) | 47.6 (46.7–48.3) | 16.7 ms | 50.0 ms | `m-lines-light.png` |
| c + a | 50.8 (50.7–51.0) | 16.7 ms | 34.6 ms | `m-lines-a-thin.png` |
| c + b, minor casings dropped | 52.5 (51.9–53.5) | 16.7 ms | 33.3 ms | `m-lines-b-major-casings-only.png` |
| c + b, all casings dropped | 57.1 (56.6–57.5) | 16.7 ms | 18.6 ms | `m-lines-b-no-casings.png` |
| c + a + b (minor casings dropped) | 52.6 (52.4–53.0) | 16.7 ms | 33.3 ms | – |
| **d. `light-terrain`: c + casings from zoom 15** | **57.1 (57.0–57.2)** | 16.7 ms | 18.5 ms | `m-lines-d-light-terrain.png` |
| `light`, terrain off (for reference) | 57.4 (57.3–57.8) | 16.7 ms | 18.4 ms | – |

Reading the pictures at the benchmark view: `light` (`m-lines-light.png`), the c + a variant and the "minor casings dropped" variant cannot be told apart by eye; with all casings dropped, and in `light-terrain`, minor roads lose a faint grey outline and look a little lighter, but every road, rail line and label is still there.

### The fix, and what it gives up

- **c, in the app (every style).** With terrain on, `web/src/lineDashes.ts` removes `line-dasharray` from the style before tangram.gl sees it, so dashed lines (tunnels, rail, boundaries, bridge roads, and the same in `muted` and any style you write) draw solid while terrain is on. Flat maps keep their dashes. This alone takes `light` from 15.9 to 47.6 fps. It had to be done in our code because the loop is inside deck.gl.
- **d, the `light-terrain` preset** (in the dropdown next to `light`, generated from the same source): `light` with road casings only from zoom 15, and the two casing layers that end at zoom 12 removed. With terrain on it measures 57.1 fps, the flat map's rate. `light` and the other presets are unchanged. With terrain off it gives up the thin grey outline of roads below zoom 15; at zoom 14.5 flat, the roads are a little lighter but unmistakable. The zoom is `TERRAIN_CASING_MINZOOM` in `web/scripts/style.ts`.

At other zooms (same method, terrain on, 3 runs):

| View | `light` | `light-terrain` | no casings at all | no line layers |
|---|---|---|---|---|
| zoom 12 | 34.6 fps (p95 131.6 ms) | 35.8 (p95 116.8 ms) | 39.8 | 38.9 |
| zoom 14 | 47.6 | 57.1 | 57.1 | 57.8 |
| zoom 16 | 44.6 | 43.3 | 52.8 | 53.8 |

At zoom 12, even with no lines, the rate is 39 fps with slow frames, so lines are not what limits it there (the cause was not looked into). At zoom 16 `light-terrain` draws its casings, so it equals `light` (44 fps); raising `TERRAIN_CASING_MINZOOM` to 17 would give the 53 fps of the no-casing row. Roads stay readable in the zoom 12, 14 and 16 pictures of both styles (`m-lines-light-z12.png`, `m-lines-light-terrain-z12.png`, `m-lines-light-z16.png`, `m-lines-light-terrain-z16.png`): at zoom 12 the thin roads are faint grey in both, at zoom 16 the two pictures are identical.

`pnpm count-draws --terrain` counts draw calls per frame (still and rotating) for a style file.

## Releases and the WebGPU spike

map-lab runs on the published releases: deck.gl 9.4.2, luma.gl 9.4.2, loaders.gl 4.5.5, `@deck.gl-community/geo-layers` and `editable-layers` 9.4.10 and `@tangram.gl/basemap-layers` 0.0.1, all from npm; `pnpm install` in `web/` is the whole setup. `web/pnpm-workspace.yaml` only keeps `allowBuilds`.

A spike tried deck.gl 10 alpha with a local build of tangram.gl master, to see whether WebGPU was ready, and was reverted. On WebGL 2 it was 13 to 21% slower and the bundle 44% larger; the `lineDashes.ts` workaround still had to stay (the dash redraw loop is in deck.gl's `PathLayer`, alpha included); WebGPU drew the whole `light` style but could not drape on terrain, because deck.gl's terrain extension had no WGSL in the alpha that tangram.gl master was built on. Revisit when tangram.gl publishes a release on a deck.gl 10 release that has the terrain WGSL.

## Contour lines

The `contours` source (`data/contours.pmtiles`, not committed) is traced once from the zoom-12 DEM tiles, like the GlobalBuildingAtlas buildings:

```
uv run --project server --group pipeline python -m pipeline.contours --api http://localhost:18790
```

It needs the tile server running: the script asks it for the `dem` tiles over the buildings' area (118.0–122.1 °E, 21.8–25.4 °N: Taiwan, Penghu, Kinmen), so they are cached and fetched with the server's User-Agent and its limit of 8 concurrent upstream requests. Result: 2,160 DEM tiles asked, 746 with land, 75 MB downloaded; 11,935 vector tiles (zoom 11–14), 97 MB. Cold DEM cache: 114 s for the download and 405 s in all; warm cache: 9 s and 308 s. The rebuild is byte-identical.

- **Intervals, in the tiles:** every 100 m at zoom 11–12, 50 m at zoom 13, 20 m at zoom 14 (and over-zoomed above). Nothing at 0 m or below. Each line has `ele` (metres) and `rank`: 3 for multiples of 1000 m, 2 for 500 m, 1 for 100 m, 0 for the rest. At zoom 11–12 every line is rank 1 or more, so the 500 m and 1000 m lines still stand out.
- **No seams:** each tile traces a grid that reaches 64 tile units beyond its edge, at the same places as its neighbours' grids (bilinear over the neighbouring DEM pixels), and keeps that margin as its buffer. Lines are simplified to 2 of 4096 units.
- **Style** (all presets, from `web/scripts/style.ts`): the `contours` line layer (width 0.4 / 0.7 / 1.1 / 1.6 px for rank 0 / 1 / 2 / 3; the lines from 100 m up are darker) and `contours_labels` (the height with its unit, e.g. "500 m" (`["concat", ["to-string", ["get", "ele"]], " m"]`), on the 100 m-and-up lines at every zoom the tiles have lines, from 11; the cause of the missing labels at zoom 11–12 was tangram.gl's line placement, which skips a label wherever the line bends more than `text-max-angle` (default 45°) under it, and the low-zoom lines are very wiggly; not collision (labels still did not appear with `text-allow-overlap` and `text-ignore-placement` on). So `text-max-angle` is 90 (was 45), `text-size` 11 (was 10) and the halo 1.5 px (was 1) so the labels read; that gives about 15 labels per screen at zoom 11 and about 35 at zoom 12 in the Guangfu view, without crowding (180° gave over a hundred and a jumble); see `m-contour-labels-*.png`), right above `hillshade`. The rank is a tile property because the style needs only a `match` on it. The credit is the DEM's.
- **Toggle:** the 「等高線」 checkbox under Overlays hides every layer of the `contours` source at once (`withoutContours` in `web/src/mapLayers.ts`). Like Sample areas it is an app control: it applies at once and does not touch the editor text. The layer list's visibility switches edit the style text, which marks the editor unsaved, waits for the 3 s apply delay and would need 2 clicks. It is in the live state (`contours`), and `render` and `maplab_render` (`contours` argument) honour it.
- **Zoom 13 → 14:** the 50 m lines that are not multiples of 20 m (50, 150, 250 …) disappear and the 20 m lines appear in between, so the lines get about 2.5 times denser while the labelled 100 m lines stay where they were.
- Frame rate (`measure-fps --gpu --terrain on --runs 3`, Hualien z14 pitch 60°): `light` with contours 27.3 fps (24.9–30.8), without 24.2 (24.1–25.1): no measurable cost (one extra line layer and one label layer).

Pictures: `docs/screenshots/m-contours-g12.png`, `-g13`, `-g14`, `-g15` (Guangfu, flat), `-gtilt` (terrain on, tilted), `-jiufen` (terrain on), `-off` (toggle off).

## Place labels: tiers

One layer, `places_locality`, draws every place (`kind` locality, neighbourhood and macrohood; `places_subplace` is gone). The tier of a place decides when it shows, its size and weight, its colors and who wins a label collision. The data's own `min_zoom` is ignored.

| Tier | Places | From zoom | Size (from → z16) | Weight |
|---|---|---|---|---|
| 1 | locality city | 4 (never fades) | 13 → 20 | Medium |
| 2 | locality town, neighbourhood suburb (區) | 10 | 12 → 16 | Medium |
| 3 | locality village, macrohood quarter | 12 | 11 → 14 | Regular |
| 3.5 | locality hamlet or locality with a `wikidata` property | 12 | 10.5 → 13 | Regular |
| 4 | hamlet or locality without `wikidata` | 13 | 10 → 12 | Regular |
| 5 | neighbourhood neighbourhood, isolated_dwelling, farm; any other neighbourhood or macrohood | 14 | 10 → 11 | Regular |

Any other locality `kind_detail` takes tier 4. In the Taiwan tiles `kind_detail` is city, town, village, hamlet, locality, isolated_dwelling and farm (locality), suburb and neighbourhood (neighbourhood) and quarter (macrohood).

**Tuning.** The values are one table, `PLACE_TIERS` in `web/scripts/style.ts` (from-zoom, size at the start and at zoom 16, weight, and per style the text color, halo width and, for satellite, text opacity; the halo color is `PLACE_HALO`). Which place is in which tier is `placeTierExpression` in the same file. Edit them, run `pnpm gen:style` and commit the regenerated `styles/*.json`. `light`, `light-terrain` and `light-hillshade-top` use the light column; `muted` has its own grey column (the teal would clash with its greys); `dark` and `satellite` use their columns instead of the colors derived from light. The sidebar row of `places_locality` has one swatch per tier, labelled 1, 2, 3, 3.5, 4 and `other` (tier 5, the fallback of the `match`); a swatch edit changes only that tier.

**Collision order.** The layer's `symbol-sort-key` is the tier times 100,000,000 plus the data's `sort_key`, and tangram.gl places the lowest key first, so a higher tier wins and `sort_key` breaks ties inside a tier. This needs one layer: tangram.gl gives each symbol layer its own priority band in style order and `symbol-sort-key` only orders labels inside a band, which is why the neighbourhood and macrohood labels were merged into this layer. The merged layer takes `places_locality`'s `text-padding` (a zoom-only property, so it cannot differ per kind); the labels of the old `places_subplace` keep their narrower `text-max-width`, letter spacing and capitals through a `case` on `kind`. The town icon is unchanged.

**Limits of the tiles.** A tile carries a place only from one zoom below its `min_zoom`. 區 (suburb, `min_zoom` 13) therefore appear from zoom 12, not 10, and cities with `min_zoom` 6 appear from zoom 5, not 4. Getting them earlier means rebuilding the places tiles with lower `min_zoom` values.

## Landmarks, road labels, contour colors

- **Landmarks:** the Protomaps flavor's own `pois` layer as text only (no icons; the flavor's icon and the text offset that made room for it are dropped, so the name sits on the spot), with its colors (hospitals, police, fire stations, courthouses and bus stations are in none of the flavor's color lists and its fallback is white, so they take the color of the other civic places, schools and town halls), kept to these kinds: station (from zoom 13), school (13–15), hospital (14), police (14–16), bus station and townhall (15), fire station (15), ferry terminal, aerodrome, university, courthouse (16). Each kind appears from the `min_zoom` its tile feature carries, so the big ones (stations, large schools, the county hospital) come first. In `muted` the pois are one grey. Hualien and Guangfu tiles carry many more kinds (restaurants, shops, parking, kindergartens, post offices, parks); they stay out to keep the map quiet. The list is `LANDMARK_KINDS` in `web/scripts/style.ts`.
- **Road labels:** `roads_labels_minor` (minor roads, service roads, paths) is left out of every preset; the major road labels stay.
- **Colors in the sidebar:** every layer in the layer list whose color is a plain color, or a `match` or `case` expression with literal colors, has a swatch with an alpha slider for each such color (a `match` or `case` gives one per output, labelled by its key, plus "other" for the fallback; the swatch writes only that output into the editor text, as `#rrggbb` when opaque and `rgba(r, g, b, a)` otherwise). That covers `contours` (key `0` = thin lines, `other` = 100 m lines and up, paint `line-color` elements 3 and 4), `contours_labels` (`text-color`), `landcover` (one per kind) and `landuse_park`. Like the other swatches the edit goes through the editor and its 3 s apply delay (it restarts on every slider tick, so the map follows 3 s after the last move); Save writes it. Layers whose color is an `interpolate` on zoom (the `roads_*` fills and casings) have no swatch. `pnpm screenshot --swatch "contours 0=#2255cc@0.6"` drives them.
- **Raster saturation in the sidebar:** every `raster` layer (the satellite style's `photo`) has a slider, -1 (grey) through 0 (the image as it is) to +1 (vivid), that writes `paint.raster-saturation` into the editor text (missing reads as 0, also after Reset, a preset switch or a pushed style, since the slider reads the text). It goes through the editor like the alpha sliders, so the map follows 3 s after the last move (measured 3.2 s), and Save, snapshots, live state and `maplab_render` carry it. The `satellite` style sets it to -0.4 (the value HC saved from the slider, now part of the satellite derivation so `gen:style` reproduces it). `pnpm screenshot --preset satellite --saturation "photo=-0.5"` drives it; `m-satellite-saturation-0.png`, `-0.5.png` and `-1.png` are Hualien station at saturation 0, -0.5 and -1.
- **Contour colors:** `rgba(168, 145, 111, a)` in `light` (a = 0.35 thin, 0.65 from 100 m up) and a grey in `muted`; the widths still tell the 100 / 500 / 1000 m lines apart. "A" was read as alpha.
- **County borders (縣市):** `data/counties.pmtiles` (not committed) holds the 33 land borders between Taiwan's 22 縣市 (6 直轄市: 臺北, 新北, 桃園, 臺中, 臺南, 高雄; 13 縣: 宜蘭, 新竹, 苗栗, 彰化, 南投, 雲林, 嘉義, 屏東, 臺東, 花蓮, 澎湖, 金門, 連江; 3 市: 基隆, 新竹, 嘉義), from Overture's `division_boundary` records (`subtype` `region`, `class` `land`, release 2026-11-18.0, the same release as the buildings) with `division_ids` naming the two sides. Overture has all 22 as `region`, `admin_level` 1, and one line per shared border, so nothing is drawn twice and the coast is left out. Build: `uv run --project server --group pipeline python -m pipeline.counties` (DuckDB reads the 515 MB GeoParquet by bounding box: 16.5 MiB downloaded; 364 tiles for zoom 7–12, 147 KB; about 3 s). Licence: ODbL 1.0 (the divisions are mostly OpenStreetMap), credited as "© OpenStreetMap contributors, Overture Maps Foundation" while the layer shows, from zoom 7 up to and including 15 (`maxzoom` 16 in the style; the z12 tiles are overzoomed above 12, which still looks right next to roads and contours at zoom 14–15). All 33 records' `sources` list only OpenStreetMap (ODbL-1.0), checked per record, so Overture's other divisions credits (geoBoundaries, Esri Community Maps, LINZ) do not apply to these lines. The layer `boundaries_county` (dashed, the flavor's boundary grey, from zoom 7) replaces the Protomaps `boundaries` layer, whose county lines miss the inland borders; the country line is unchanged. There are no township or village lines (Protomaps has too few, and the official village data cannot be fetched by script).

## Basemap rules for overlays

Labels and markers for disaster tickets will be drawn on top of this basemap, so it keeps out of their way:

1. Saturated reds, oranges and yellows are reserved for ticket overlays; no basemap color in any preset uses them. Pale tints, such as the highway color `#f4d2c5`, are fine.
2. Overlay labels are darker, bolder and larger than any basemap label, and have a white halo.
3. The contour lines stay switchable (the 「等高線」 checkbox), and a ticket screen may start with them off.
4. `muted` is the style for screens with many tickets.

`web/scripts/style.test.ts` checks rule 1 for every preset: every color in every paint property (including each output of a `match` or `case` expression, each stop of an `interpolate`, and rgba or hex-with-alpha values) must not have a hue from 0° to 60° or from 330° to 360° together with an HSL saturation of 0.5 or more and a lightness from 0.25 to 0.8. That catches `#cb6704` (hue 30°, saturation 0.96, lightness 0.41) and `#ff0000`, and passes `#f4d2c5` (hue 17°, saturation 0.68, lightness 0.86), greens, greys and the pink `#ef56ba`. To keep the check true, the landmark layer keeps only the color branches of the kinds it shows (stations and civic places).

## The dark preset

`dark` is built by `web/scripts/dark.ts` from the generated `light` style (`toDark`), so later changes to light carry over when `gen:style` runs. It has light's layers, order, filters, zooms, widths and alphas, and uses the v4 dark sprite (`/assets/sprites/v4/dark`, served by the tile server from the already credited basemaps-assets).

- **The rule** (`darkHex`): every color in a layer's `*-color` paint property, including each output of a `match` / `case` and each `interpolate` stop, is taken to OKLab. Its hue stays, its chroma is capped at 0.09, and its lightness L is flipped and stretched: L' = 0.18 + (1 − L)^0.6 × (0.95 − 0.18). White ground becomes `#121212`, black text `#eeeeee`. The power 0.6 matters because light's ground, roads and buildings are all within a few percent of white and a plain flip would put them all at the same dark grey. Alpha is kept. Text therefore becomes light and its white halo dark.
- **Overrides** (the only hand-set values, `OVERRIDES` in `dark.ts`): `hillshade` (shadow `#050709`, highlight `#4a5256`, accent `#101518`; flipping would light the shaded side), `contours` (thin `rgba(190, 170, 140, 0.12)`, 100 m and up `rgba(200, 180, 150, 0.3)`) and `contours_labels` (`rgba(205, 185, 155, 0.75)`), because the flipped tan was brighter than the slopes, `buildings` (`#3a3835`) and `buildings-3d` (`#3f3d39`), so a dense town does not glare. Water, roads, land cover, county lines and landmarks follow the rule.
- **Overlays:** the warm, saturated color test and the 縣市, contour and building checks apply to dark like the other presets.

### Readability

WCAG contrast of the main label layers' text against the ground and against its halo (`pnpm exec node scripts/colorReport.ts` prints both tables; the tests require dark to be at least as good as light):

| Layer | light: ground / halo | dark: ground / halo |
|---|---|---|
| places_locality (the faintest tier, 5) | 2.89 / 2.89 | 4.20 / 4.06 |
| roads_labels_major | 4.42 / 4.42 | 5.64 / 5.64 |
| water_label_lakes | 3.24 / 2.94 | 4.49 / 3.44 |
| pois | 5.99 / 5.99 | 6.43 / 6.43 |
| contours_labels | 1.95 / 1.95 | 5.94 / 5.94 |

(Where ground and halo agree, the halo is the ground's own color.)

### Color-blind check

OKLab distance of the pairs a reader must tell apart, as seen normally and simulated for protan, deutan and tritan vision (Viénot et al. 1999 matrices for protan and deutan, Machado et al. 2009 for tritan; `scripts/color.ts`). The test flags a pair that falls under 0.02, about the smallest difference seen side by side, unless light's pair is already that close; the translucent colors are laid over the ground first.

| Pair | light: normal / protan / deutan / tritan | dark: normal / protan / deutan / tritan |
|---|---|---|
| water / land | 0.038 / 0.030 / 0.037 / 0.041 | 0.103 / 0.107 / 0.102 / 0.104 |
| park / ground | 0.067 / 0.061 / 0.061 / 0.053 | 0.137 / 0.139 / 0.137 / 0.131 |
| highway / other roads | 0.089 / 0.098 / 0.080 / 0.094 | 0.115 / 0.093 / 0.113 / 0.122 |
| contours / ground | 0.215 / 0.222 / 0.212 / 0.212 | 0.204 / 0.201 / 0.205 / 0.205 |

No pair is flagged. Light's water and land are the closest (0.03 to 0.04) and that is light's own palette; dark separates them better.

`m-dark-*.png` in `docs/screenshots/` are the dark renders, each next to its `-light` twin.

## The satellite style

`satellite` is the NLSC orthophoto under the map's labels. It is derived from `light` in `web/scripts/satellite.ts` (`toSatellite`), like `dark`, so later light edits carry over.

- **Source:** the 國土測繪中心 WMTS layer `PHOTO2` (正射影像圖(通用), the photo without baked-in roads or labels; the capabilities document lists it beside `PHOTO_MIX`, the photo with them), `https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}` (JPEG, y before x), credited "© 內政部國土測繪中心"; terms: https://maps.nlsc.gov.tw/pro/use_clause.jsp (free use and public display with the credit). The credit is the raster source's attribution, so it shows while the satellite style is on. The tiles carry a faint, tiled "NLSC <survey year>" watermark (visible at zoom 16 and 17 in `m-satellite-guangfu-z16.png` and `m-satellite-station-z17.png`); it is part of NLSC's image and is left as is.
- **Zoom range:** 0 to 20. Found by probing Hualien City, Guangfu, the Central Range, Kinmen and Penghu at zoom 10, 14, 17, 19, 20 and 21: all answer with a JPEG up to 20 and with an empty `image/gif` (status 200, no body) at 21. The style's source has `maxzoom` 20, and the map overzooms above it. Typical tile: 18 KB (median).
- **Outside coverage** the service answers 200 with a flat dark-blue JPEG, not an error: 1,716 bytes at most zooms (also at zoom 0, 4 and 5 over the sea) and 1,653 bytes at zoom 8 to 11 over the sea; zoom 1 to 3, 6 and 7 are real small images of the world. The server knows the two flat ones by MD5 (`blank` in `config.toml`), and treats them, a 404, an empty body and a non-image answer as "no picture".
- **Server pass-through:** `server/xyz.py` (`XYZReader`) serves one XYZ raster service (`[sources.photo]`, a URL template with `{z}`, `{y}`, `{x}`) through the same route, disk cache (key: source, version, z/x/y; bump `version` to drop it), user agent and request limit as the PMTiles sources. A tile with no picture is 204 and remembered as empty; a failed request is 502 and not cached; past `maxzoom` nothing is asked. The host needs `relax_x509_strict = true`: Python's strict X.509 check rejects its certificate, as it does in the team's backend, so the source's client uses a context with only `VERIFY_X509_STRICT` cleared (certificate and hostname verification stay on, `relaxed_tls()`).
- **Style:** a sea-colored background and the photo at the bottom; no ground, land use, water, hillshade or flat building fills (the photo shows them); casings, paths, service roads, rail and tunnels are dropped, and highways, major roads, links and their bridges are thin white lines at alpha 0.4, minor roads at 0.2 (they help the labels and add little over the photo's own roads; at 0.65 and 0.3 they drew wide blurry white bands on steep slopes with terrain on, e.g. Jiufen, `m-satellite-jiufen-all.png`; with roads off the bands are gone, `m-satellite-jiufen-noroads.png`, while contours add only thin lines, `m-satellite-jiufen-nocontours.png`; the remaining soft edge is the road line stretched by draping). Labels are white with a dark halo (`#14181c`, 1.5). 縣市 and country lines are white at 0.9; contours are white at 0.15 (thin) and 0.35 (100 m and up), their heights white, all still editable with the layer-list swatches and the 「等高線」 switch. 3D buildings stay, as white at opacity 0.35, so the photo shows through. Terrain drapes the photo like any other layer. The warm-colour test skips raster layers (the photo is exempt) and checks every colour of the overlay layers.

## Styles

`styles/*.json` are generated from the Protomaps flavors in `web/scripts/style.ts`; the sidebar can also edit and save them. `light-terrain` is `light` with fewer road casings, for 3D terrain (see "Terrain and line layers").

```
cd web && npx pnpm@11.24.0 gen:style
```

## Map overlays and Storybook

The markers, clusters, areas and H3 cells of the main app's map, drawn as deck.gl layers by one shared code (`web/src/overlays/`) from one saved style file (`overlays/app.json`). Storybook and map-lab both go through `createOverlayLayers(data, style)`, so what is designed in a story is what appears on the map.

| Component | Drawn as |
| --- | --- |
| Ticket (a drop with its type's icon, or a burst; filled when waiting, outlined when in progress), station (a square with its type's Lucide icon), building (a square with the Building icon and, when `building.showCount` is on, a count badge); normal, dimmed, selected | `IconLayer`, one SVG per item and state (`points.ts`; the app's own ticket glyph paths) |
| Glow by priority | `IconLayer` of a radial-gradient SVG, one layer per level (critical, high), under a waiting ticket of that priority and under a cluster holding one (`glow.ts`) |
| Draft-point crosshair | `IconLayer` of an SVG |
| Clusters (a gradient of the kind's token, 3 sizes, admin `solid`) | `IconLayer` of an SVG with a gradient and the count |
| 危險區 stripes | `PolygonLayer` with `FillStyleExtension` (procedural hatch, kept in screen pixels) |
| 責任區, 標示區, hidden 標示區 | the fill: a `BitmapLayer` of a distance-to-outline picture (`fade.ts`) tinted and faded in opacity; the edge, the dash (`PathStyleExtension`) and picking: a `PolygonLayer` |
| Area label | `TextLayer` with background at the middle of the area's box |
| H3 「N 求助」 cell | `H3HexagonLayer` (`h3-js`) plus two `TextLayer`s, count and unit |

`overlays/app.json` has one entry per component: `font`, `tokens` (the design tokens, below), `building` (`showCount`), `teardrop` (sizes of the drop, the squares, the badge, the selected scale and the anchor), `glow`, `tooltip`, `draftPoint`, `cluster` (ring, sizes, the admin `solid` sizes), `area` (`hazard`, `team`, `mark`, `hidden`, `label`), `cell` and `dark` (the settings that differ on the dark map, round 18). Values are the app's (design tokens resolved to hex; text sizes are the site's tablet step, `displayTextSize`), except where the proposals of rounds 14 and 15 differ.

**Round 14 (HC's proposals).** (1) Every Storybook story has a description of where the component is used in the app and what decides its look (read from the Frontend's marker code), and a caption under each sample naming its state. (2) Pins and building cards carry no text. Hover shows a tooltip with the name and the status or station type (a building: its count); on a touch screen a tap (a pointer event of type touch, no switch needed) selects the pin and shows the same tooltip, a tap elsewhere closes it. The tooltip is one hook, `overlays/useTooltip.tsx`, with one React element (`Tooltip.tsx`), used by Storybook and map-lab. It keeps which item it is for and looks it up in the current data on every render, so it follows the item when it moves (or, in the guest view, when a zoom change moves its pin to another cell centre) and goes when the item is deleted, undone away or merged into a cluster; it sits just above the item's drawing (the sprite's anchor), so it clears a cluster disc or a building card. It is fed by the `tip` that `itemsToOverlayData` puts on each item and read from deck.gl's `onHover` / `onClick` pick; deck.gl's own `getTooltip` could not be pinned to a pin after a tap. The Touch mode switch (map-lab's panel, and each story) makes a mouse click act as a tap, for testing on a desktop. (3) An urgent ticket glows (its colour is the `tokens.urgent` token since round 15): `glow.size` (px beyond the icon), `glow.strength`; a cluster holding an urgent ticket glows too (`glow.clusters`, on). `glow.pulse` (off) pulses the opacity between `glow.minOpacity` and 1 every `glow.pulsePeriod` s: with it off there is no timer and nothing redraws; with it on a 125 ms timer (none while the tab is hidden) re-renders eight times a second, and only the glow layer is cloned with a new opacity (`withGlowPhase`): the scene's data, clusters and sprites are not rebuilt. (4) An area has no boundary line unless it is picked; a hidden 標示區 keeps its dashed one; fills, stripes, labels and the dimmed state stay. (5) The guest view draws no hexagons: each guest ticket is a pin at the centre of its H3 cell at the backend's resolution (see below), clustered like any tickets; same-cell tickets share a point and stay one cluster disc at every zoom, whose tooltip lists the titles (the first eight, then a count); a picked ticket stays inside its stack. A building card shows only the icon and, when `building.showCount` is on, its 「N 件」; an empty card is the icon alone. The H3 grid is a lab-only debug view, and the hand-placed 「N 求助」 cell is captioned as not used on the public site.

The server serves it at `GET/PUT /overlays/app` (the same save, history and undo code as `/style/{name}`; history under `data/live/overlays-history/`, `POST /overlays/app/undo`) and sends an `overlays` event when the file changes. map-lab draws the placed overlay items from it (see the next section) and reads the file again on each event. Not draped on terrain yet.

Storybook (v10, Vite 8, React 19) runs on 16795 with one story per component group, a Backdrop toolbar (crops of the light, dark and satellite basemaps in `web/src/overlays/stories/backdrops/`, made with `render.ts` at 960×540) and controls for colour, alpha, size, width, dash and sample text and counts. **Save** writes the edited values to `overlays/app.json` through the server:

```
MAPLAB_API=http://localhost:18795 npx pnpm@11.24.0 storybook     # needs the tile server running
npx pnpm@11.24.0 build-storybook
npx pnpm@11.24.0 check-stories [--shot <story id>=<file>]          # every story, console errors fail
```

Pictures: `docs/screenshots/m-overlays-storybook-pins.png` and `m-overlays-storybook-areas.png`.

### The test bed in map-lab: components panel, clusters, areas, guest view, H3 grid, scenes

The right panel lists the components with a preview each (the shared code's own icon). Drag one onto the map to place it where the pointer is; drag a placed item to move it (the map does not pan while the pointer is over an item), click it to pick it (the picked state of a teardrop, cell or area is drawn), **Delete** key or the panel's button to delete it. Placing and moving use the flat map's pixel-to-position maths, so on tilted 3D terrain they land off the pointer (and picking is off while terrain is on).

Clusters form from the placed tickets and stations, as in the app: tickets with tickets and stations with stations; buildings, cells, areas and the picked teardrop do not; a cluster joins members within 80 px (leaflet.markercluster's default radius, which `rescue-map-canvas` leaves unchanged; here `supercluster` with radius 80 at deck.gl's 512 px world) at every zoom (the app sets no `clusterMaxZoom`); the colour is the kind's token (or the admin `solid` disc, the panel's Clusters select); the size is by count (under 10, under 100, more). `supercluster` groups hierarchically where markercluster groups on a grid, so the clusters are alike but not identical, and the spiderfy at the deepest zoom is not ported.

A scene is `{version: 1, view: {longitude, latitude, zoom, bearing, pitch}, style: <basemap style name>, clusterAppearance: "gradient" | "solid", guestView: bool, h3Grid: bool, items: [...]}`; an item is `{id, component, position: [lng, lat], ...}` with `label`, `tickets`, `stationType`, `taskType`, `priority`, `count`, `urgent`, `polygon` (an area's ring) and `cell` (an H3 index) as the component needs. The panel's Scenes box saves to and loads from `data/live/scenes/<name>.json` (`GET /scenes`, `GET/PUT /scenes/<name>`, with history and undo like the styles). The committed samples are in `overlays/scenes/` (not in `data/`): `scene-sample.json` (every point, cluster and area component over Guangfu at zoom 16), `scene-guest.json` and `scene-jiufen.json`. To load one in the panel, copy it into the server's folder under a name of lowercase letters, digits and hyphens (`cp overlays/scenes/scene-sample.json data/live/scenes/sample.json`; the panel's list refreshes when the page loads) and pick it under Scenes. To draw one headlessly: `node scripts/render.ts <state.json> <out.png> --scene ../overlays/scenes/scene-sample.json`.

**Areas.** The panel's Areas box picks a kind (危險區, 責任區, 標示區, hidden 標示區) and starts drawing: click corners; click the first corner or double-click (or Enter) to finish; Esc cancels. A corner that would make the outline cross itself is refused, and the outline shows red while the pointer is where such a corner would go; it cannot be finished while it crosses. Pick an area (click it) to edit it: drag a corner (the outline turns red if the edit would make it cross itself, and on release it goes back to the last outline that did not cross), click a corner to remove it (a triangle keeps its three; a removal that would cross is ignored), click a 「+」 to add a corner at the midpoint (a 「+」 is always shown between every two corners, as in the app, not only under the pointer), drag the area's body to move it, Delete or the panel button to delete it. The area itself is the Part 1 area component; the corner handles (white dot with a dark rim, red when invalid), the tentative outline and the 「+」 dots take the values of `areaEdit` in `overlays/app.json`, which are `rescue-map-canvas`'s (`POLYGON_STYLES`, `createEditCornerIcon`, `EDIT_MIDPOINT_ICON`). The tentative outline is solid where the app's is dashed 6 6 (the layer takes no dash).

**Guest view and H3 grid.** The panel's Guest view box shows the placed tickets (the ticket teardrops) as a guest sees them: each at the centre of its H3 cell at the resolution the backend picks for the zoom (`zoom_to_h3_resolution` and `coarse_resolution` in `Backend/app/db/h3.py`: one zoom level is 2 / log2(7) resolution steps, zoom 13 is resolution 8, and a guest never gets finer than 8; the site's zoom is Leaflet's, one above deck.gl's, which `guestResolution` adds), clustered like any tickets; a ticket cannot be dragged while the guest view is on (it is drawn away from where it is, so a drag would make it jump). Urgent is the site's rule (`resolveTicketVariant`; the backend's `CALM_PRIORITIES` and in-progress test differ a little: the backend counts an assigned or accepted ticket urgent, the site does not): urgent unless the priority is low or medium or the ticket is in progress. The H3 grid (debug) outlines the cells over the view at that resolution, and is not drawn when the view would hold more than 1500 cells. A 「N 求助」 cell dragged from the panel (not used on the public site) snaps to the cell under the pointer at that resolution; the panel's Cell fields set its count and whether it is urgent (and change the picked cell).

**Why `@deck.gl-community/editable-layers`.** It works: `9.4.10` is built against our deck.gl `9.4.2` and luma.gl `9.4.2` (its peers are `~9.4.1` and `~9.4.2`), and on WebGL in the real app it draws, drags and removes corners. It does not give three things, so the lab adds them on top: a refusal to cross itself (`DrawAreaMode` wraps `DrawPolygonMode`; the library only checks at the end and then throws the drawing away), the always-visible 「+」 handles (its handle between corners follows the pointer; `ModifyAreaMode` drops it and map-lab draws and picks its own), and the red state on release (`App.reshape`). The crossing rule itself is `crossesItself` in `web/src/overlays/geometry.ts`, with a twin in the MCP server.

The MCP server has `maplab_list_items`, `maplab_place_item`, `maplab_move_item`, `maplab_delete_item` (they send operations to the open page through `PUT /live/scene-ops`, which the page applies and reports back in its live state), `maplab_get_overlay_style`, `maplab_set_overlay_style`, `maplab_undo_overlay_style`, `maplab_list_scenes`, `maplab_save_scene` and `maplab_load_scene`, `maplab_draw_area(kind, points, label?)` (refuses a self-crossing outline), `maplab_set_guest_view(on)`, `maplab_set_h3_grid(on)` (a debug view) and `maplab_list_components` (every component name with its kind and options). A cell is placed with `maplab_place_item(component="cell", count, urgent)`; the page snaps it to the grid. `move_item` and `delete_item` check the id against what the page last reported, which it does about a second after a change, so an item placed a moment ago may be refused for about a second.

**Round 15 (HC's proposals).** (1) **One-line tooltip**: a pin says 「title · status」 (a station 「title · station type」), a building 「name · N 件」, a cluster or a same-cell stack its count (「N 張」 for tickets, 「N 站」 for stations, the app's own units) and as many whole titles as fit (「5 張 · 任務單 09、任務單 10…」); a line that is too long is cut with 「…」, never wrapped (`tipText` in `tooltip.ts` measures with the same rough text width as the sprites; the box also has `nowrap` and an ellipsis as a safety). `tooltip.maxWidth` is the width. (2) **One icon set, the teardrops**, on every page: a ticket is the drop (burst when urgent, hammer when in progress), a station the square with its type's icon, a building (開啟空間) the square with the Building icon and a count badge (`building.showCount`). The round pin, the building card and the dot are gone. The components are `teardrop-ticket-urgent`, `teardrop-ticket-in-progress`, `teardrop-station` and `teardrop-building`; an old name in a saved scene loads as its teardrop (the MCP tools take only the new names) (`renameLegacy` in `scene.ts`: `pin-ticket-urgent`, `pin-ticket-in-progress`, `pin-station`, `building` map to the same kind, `teardrop-drop` to a station, `teardrop-square` to a building, and `teardrop-dot` to a ticket, urgent unless its colour was a low or medium priority), and the item's `color` is dropped. (3) **Clusters by kind**: one supercluster index for tickets and one for stations, so a ticket and a station at one point never share a cluster; a building never clusters. A ticket cluster and a station cluster whose discs would overlap are moved apart on the screen (`separate.ts`): in pixels at the whole zoom the clusters were made at, each overlapping pair moves half the overlap away from each other along the line between them (a tie goes left for tickets, right for stations), over and over until nothing overlaps (a push can bring a disc against another), leaving 4 px. A disc that overlaps nothing does not move. This is the simplest way that holds while zooming: the clusters are made again for each whole zoom and the pixels only grow between two whole zooms, so a pair apart at one stays apart; the glow and the tooltip follow the moved disc. (4) **Design tokens**: `tokens` in `overlays/app.json` is the one set that pins, clusters, the glow and the areas read: `kind.{ticket,station,building}` (the icon's colour and the colour of its clusters: the gradient is the token mixed toward white by `clusterTint`, the admin `solid` disc is the token), `onKind` (the icon on it), `urgent` (the glow), `selected` (the ring), `dimmedAlpha`, `clusterText`, and `area.{hazardStripe,hazardEdge,team,mark}`. The draft-point crosshair and a normal 「N 求助」 cell (a darker edge of it) read the ticket token too; the shadow of every kind is `tokens.shadow` (round 16). There is no cluster colour of its own. Storybook has a **Design tokens** page (every token as a swatch with its name and hex, editable, saved like the other settings) and a story per icon type, **Ticket**, **Station** (every station type) and **Building**, each showing normal, urgent, in progress, selected, dimmed, the hover tooltip and the clusters, with a caption under each, on the light, dark and satellite backdrops (the toolbar); the old pins, teardrops and clusters stories are replaced. (5) **Area fill gradient** for 責任區 and 標示區 (the hidden one too): the fill is today's alpha at the outline, stays so for the first `area.team.fadeStart` / `area.mark.fadeStart` (0.33; 0 fades from the edge) of the way from the outline to the deepest point inside, then falls in a straight line to nothing there (round 17 changed this: `fadeEnd` ends the fade earlier, and the defaults are `fadeStart` 0 and `fadeEnd` 0.4). "Deepest" is where the biggest circle that fits in the area is centred, so a long thin area fades across its width and an L-shaped one along both arms. It is done with a small picture per area (`fadeField` in `fade.ts`: about 96 px on its longer side, at least 24 across its shorter side and at most 768 along its longer one, so a long thin area still has a gradient; each pixel's distance to the outline as a share of the deepest distance, partly covered at the outline) drawn by a `BitmapLayer` with linear filtering, tinted with the area's token and given the fill alpha as its opacity; the polygon layer keeps the edge, the dash and picking (its own fill is a 1/255 alpha so that a click inside still picks the area). Stacked inset bands would need a polygon-offset routine (no package for it here) and show steps; a shader needs a distance per pixel, which a triangulated outline does not have. The picture is made once per outline and fade start and end. Hazard stripes, labels, the selected boundary and the dimmed state are unchanged.

**Round 16.** (1) **Shadow per kind**: `tokens.shadow.{ticket,station,building}` is the shadow under that kind's icon, seeded as its kind colour 45% toward black (`#7D4310`, `#145066`, `#44345C`), editable on the Design tokens page like the other tokens. Before, an icon's shadow was the ink colour (`teardrop.inkColor`) and a cluster's the app's orange (`shadow.color`) whatever its kind. A cluster now takes its kind's shadow token too: it is one token per kind, a ticket icon and a ticket cluster look alike, and `shadow.color` (whose alpha, blur and offset were already overridden by the cluster) and `inkColor` are removed. The cluster's own alpha, blur and offset are unchanged. (2) **`maplab_list_components`** (MCP) lists every component `maplab_place_item` and `maplab_draw_area` accept, with its kind, a line on what it is (`about`), the `place_item` fields it takes, an area's `draw_kind`, and the station types. It reads `overlays/components.json`, the table the server builds `COMPONENTS` from and validates names against; the page's own list (`COMPONENTS` in `scene.ts`, its glyphs and station type words) is checked against the same file by a unit test, so the two cannot drift.

Round 16 pictures: `docs/screenshots/m-overlays16-*.png` (tokens; ticket, station and building on light, dark and satellite).

**Round 17 (HC's tweak).** The 責任區 / 標示區 fill is coloured only in a band along the outline. `area.team.fadeEnd` and `area.mark.fadeEnd` (the hidden 標示區 uses the mark one) are the share of the way from the outline to the deepest point where the fill is fully clear: whole up to `fadeStart`, a straight fade from `fadeStart` to `fadeEnd`, clear inside. The defaults are now `fadeStart` 0 and `fadeEnd` 0.4 (they were 0.33 and an implicit 1). A `fadeEnd` at or below `fadeStart` counts as just above it (`fadeValue` clamps, never an error). The fade picture is cached per outline and per start and end. Hazard stripes are unchanged. **Tuning a setting in map-lab (round 17, part 2).** The right panel has a **Style** section for the kind of the picked item (or of the component last clicked in the list): the same controls as that kind's Storybook story (ticket, station, building, H3 cell, and one list for all the areas: each kind's `fillAlpha`, `fadeStart`, `fadeEnd`, the hazard's `fillAlpha`, the colours, edge widths and so on). Moving a control changes the map at once. **Save** writes `overlays/app.json` (through `PUT /overlays/app`, which keeps the old file in the history; only the controls you moved are written, onto the file as it is then, so another change to the file since is kept). **Reset** goes back to the saved file while there are unsaved edits, and with none it undoes the last save (`POST /overlays/app/undo`, once per press). The list is one table, `CONTROLS` in `web/src/overlays/controls.ts` (path, type, min, max, step); a story turns it into Storybook controls (`argTypesOf` in `stories/stage.tsx`) and adds its `sample.*` controls, which change the sample and not the style, so they are not in the panel. A change to the file from outside (Storybook, the MCP tools) replaces the unsaved edits.

**Round 23 (official releases, WebGL 2 only).** The app is back on deck.gl 9.4.2 with `@tangram.gl/basemap-layers` 0.0.1 from npm (see "Releases and the WebGPU spike"), and the Graphics switch, `?gpu=` handling, the scripts' `--backend` option, `check-webgpu` and the MCP `maplab_render` `gpu` parameter are removed (see "Graphics: WebGL 2 only"). The readout and the live state no longer name a graphics API. tangram.gl 0.0.1 lacked nothing map-lab uses; compared with the alpha stack it draws a few more labels (e.g. contour heights and road names at Jiufen) and its 3D building walls are a little lighter. Before/after pictures (`--gpu`, same view and size): `docs/screenshots/m-overlays23-{light,dark,satellite,terrain,scene}-{before,after}.png`; the Ticket and Areas stories `m-overlays23-{ticket,areas}-all.png`; `m-overlays23-area-edit.png` is an area drawn (four corners, double-click to finish) and one corner dragged in the app.

**Round 24 (place-label tiers).** Place labels follow the tiers in "Place labels: tiers": the two 大稻埕 (Taipei's village from zoom 12, the hamlet in 天母 from zoom 13 and smaller and fainter) no longer look the same, and `places_subplace` is merged into `places_locality` (its sidebar row and toggle are gone). Before/after pictures (`--gpu`, tilt 0, 1280×800): `docs/screenshots/m-places24-{taipei,guangfu}-{light,dark,satellite}-z{10,12,13,14}-{before,after}.png`, and `m-places24-guangfu-riverbed-satellite-z{14,15}-after.png` over the 光復溪 riverbed, and `m-places24-bitan-light-z12-{before,after}.png` (碧潭, a hamlet with Wikidata, near the centre).

**Round 22 (the building badge).** The count badge is now centred over its square, whatever the count's width (before, its right end sat 2 px in from the square's right edge, so a one-digit badge was about 3 px right of centre and a three-digit one 4 px left). `teardrop.badge.offsetX` and `offsetY` (px, right and down, 0 by default) move it from there: 0 is the centred position with today's 2 px overlap of the square's top edge (`BADGE_OVERLAP` stays as the vertical 0 point). The badge's reach (glow, tooltip lift) follows the vertical offset only (a sideways offset does not change it), and the badge, its 1.5 px line included, is held inside the sprite's room (16 px around the 42 px box), the drawing and the reach reading the same held position, so no offset cuts it off or lifts the glow above it. The badge can rise about 7 px from its centred position (at the 30 px square and 16 px badge its top is 8 px above the 42 px box when centred, and the sprite has only 16 px of room above the box, less half the badge's 1.5 px line), so the `offsetY` control starts at −8; going down or sideways has more room (±20 fits). That guarantee holds at `selectedScale` 1 (HC's setting): a larger `selectedScale` scales the whole body, so a badge held at the limit can be cut when its building is selected. The settings are in the Building story controls and map-lab's Style panel, and `maplab_set_overlay_style` sets them like any existing path (`teardrop.badge.offsetX` = 3). Dark and satellite have no twins. The number is centred in the pill: measured by drawing each badge's `<text>` alone at 8× in the headless browser and comparing its ink box to the pill's rectangle, the digits sat 0.44 to 0.56 px below the pill's centre (the old `+ 0.5` nudge pushed them down) and within -0.6 to +0.2 px sideways; with the nudge removed they are within -0.06 to +0.06 px vertically for 1, 12, 123 (sideways unchanged; a lone "1" reads 0.6 px left because of the glyph's own side space). Pictures: `docs/screenshots/m-overlays22-building-all.png`, `-badge-zoom-before.png` / `-badge-zoom-after.png` (4× crops of 1, 12 and 123 from `scenes/scene-badge.json`, with the square's centre line in red) and `-storybook-controls.png`.

**Round 21 (icon size and line width; no Storybook save buttons).** The glyph inside every teardrop and square is now two settings under `teardrop.icon` (the same on every map; dark and satellite have no twins): `size` (15 px) and `lineWidth` (1.4 px, as drawn on screen). The Lucide glyphs are drawn in a 24-unit box, so the stroke written into the sprite is `lineWidth × 24 / size` (`glyph()` in `sprite.ts`); the line stays 1.4 px whatever the size. The station and building squares use `icon.size` as it is; a ticket's type icon is `icon.size` px in the default 26 px drop and scales with `teardrop.drop.size` (a 44 px drop has a 25.4 px icon), as before. The no-type burst (a filled path, so it has no line) follows `icon.size` too: its scale is multiplied by `size / 14` (14 was the old fixed size). Only `points.ts` calls `glyph()`: cluster discs, the panel's lists and the tooltips are unchanged. Both settings are in the Ticket, Station and Building story controls and so in map-lab's Style panel. Storybook's own "Update story" / "Create new story" buttons are hidden (`controls.disableSaveFromUI` in `.storybook/preview.ts`): they rewrote the story file and reset the controls, so the story's "Save to overlays/app.json" is the only save. Pictures: `docs/screenshots/m-overlays21-{ticket,station,building}-all.png`, `-storybook-controls.png` (icon size 22 and line width 2.4 moved, no save buttons), and `-scene-before.png` / `-scene-after.png` (`scenes/scene-icons.json`: five ticket types, four stations and a building; before is the code of the previous round).

**Round 20, areas (責任區 and 標示區 vanished on dark and satellite).** The `dark` and `satellite` parts now hold area settings, laid over the style like the rest: team #818CF8 and mark #4ADE80 on dark, #A5B4FC and #5EEAD4 (a mint that stays apart from the forest) on satellite (`tokens.area.*`); `fillAlpha` 0.30 (dark) and 0.35 (satellite) against 0.14, the same fade band, and the hidden 標示區's `fillAlpha` 0.16 and 0.18 (its dashes are kept). New is `area.restEdge` (`width`, `color`, `alpha`): a thin line round every 責任區 and 標示區 that is always there, though an area otherwise has a boundary only while selected. It is off in the base (width 0, so light draws nothing new) and on dark (the lighter colours and the stronger fill carry the area, and the rule stays "no boundary unless selected"); the satellite part turns it on (1 px white at 0.7), where it is not needed to see the area (the fill carries it) but keeps the corners crisp over busy imagery. Set its width on either part to change that. 危險區 and the selected boundary read well on both maps and are unchanged. Edit them in the Areas story's "dark" and "satellite" control groups (`AREA_CONTROLS` in `controls.ts`, same mechanism as the glow's), and in map-lab's panel while that basemap shows. `scene-glow.json` now has a 責任區 and two 標示區 (one hidden). Pictures: `docs/screenshots/m-overlays20-areas-all.png`, and `-scene-dark.png` / `-scene-satellite.png` (re-rendered with the areas).

**Round 20 (the dark and satellite glow was too much).** (1) **Edited in Storybook**: the Ticket story lists, beside its light controls, a "dark" and a "satellite" group (Storybook control categories) with every glow setting of that part: the two level colours (`tokens.glow.*`), each level's ring width, halo size and strength and ping on/off, and the shared ring gap, keyline width and colour, ping scale, ping start opacity, `pulsePeriod`, `minOpacity` and `glow.clusters` (`TICKET_CONTROLS` in `controls.ts`: the ticket list plus a `dark.` and `satellite.` twin of each glow path). A twin whose key the part does not name shows the value it inherits; moving it writes that key into the part, and Save writes only the controls that moved, into the part they belong to. The Design tokens page is unchanged (its layout is one colour per cell, which the glow's widths and strengths do not fit; the two level colours are already there). (2) **Softer defaults, in the `dark` and `satellite` parts only**: ring 2 px (critical) and 1.5 px (high), halo strength 0.45 and 0.35, `pingScale` 1.4, and the new `glow.pingOpacity` (1 in the base, 0.6 there): a ping's opacity is `pingOpacity` × (1 − phase) (`pingLook`). Light is untouched (its style is still `overlays/app.json` itself). Pictures: `docs/screenshots/m-overlays20-ticket-all.png`, `-storybook-controls.png` (dark crop with `dark.glow.critical.ringWidth` moved to 5), `-scene-dark.png` and `-scene-satellite.png` (`scene-glow.json`).

**Round 19 (HC's feedback on round 18).** The light map is exactly as it was (the style used on light is `overlays/app.json` itself, with no part laid over it). `dark` is redone and a `satellite` part is new; both hold only the settings that differ and are laid over the style by `withBasemap` (`style.ts`) where the style is read for drawing. **Which basemap is showing** (`basemapOf`): the sidebar's selected style key ("dark", "satellite") and the style's own name ("map-lab dark") are both asked and either saying dark or satellite counts, so a style edited under another key, or drawn headlessly by `render` from a saved state (which always opens the "light" key), is still told right; anything else (light, muted, the terrain and hillshade styles) is light. Storybook uses the backdrop. (1) **Dark colours**: lighter, softer tints of the same hues (ticket #F2A65A, station #5BB8DA, building #A98BD6), dark ink (#1E293B) on the filled pins (an in-progress drop is a dark drop outlined and iconned in the tint), a 1 px near-black keyline instead of the white ring, flat clusters (`clusterTint` 0) with dark count text, and no shadows (`tokens.shadowStrength` 0; it scales every shadow, 1 on light). (2) **Glow on dark and satellite**: one design for both: a crisp ring in the level's colour (`tokens.glow.*` become #FF5252 and #FFB020; `glow.<level>.ringWidth` 3 and 2 px, `glow.ringGap` 2 px outside the pin) over a stronger soft halo (`strength` 0.9 and 0.7), the same on a cluster holding such a ticket; satellite adds a 1 px white keyline outside the ring (`glow.keylineWidth`, `keylineColor`). Critical does not flicker there: `glow.critical.ping` draws a second layer of just its ring that spreads to `glow.pingScale` (1.8) times its size while it fades out, once per `glow.pulsePeriod` (the glow layer's phase; `pingLook` in `glow.ts`); high is steady. Light keeps the soft blur and the opacity pulse. (3) **Dimmed on dark and satellite is grey, not faded**: `tokens.dimmedGrey` (0 on light) takes a dimmed pin's fill toward `tokens.dimmedFill` (#94A3B8 dark, #CBD5E1 satellite) and its glyph toward `dimmedInk`, at `dimmedAlpha` 0.9, keeping the shape and the keyline, for a ticket (either status), a station and a building; clusters have no dimmed state. A scene item can say `dimmed: true` (`scene-glow.json` has a dimmed station and building). The Design tokens page has a third column (satellite), and map-lab's panel shows and edits the part of the map showing. Pictures: `docs/screenshots/m-overlays19-{ticket,station,building}-all.png`, `-tokens.png`, `-scene-dark-{before,after}.png` and `-scene-satellite-{before,after}.png` (`scene-glow.json`; "before" is round 18's code, which ignores `dimmed`).

**Round 18 (HC's proposals).** (1) **Ticket types**: the drop carries its type's Lucide icon, each unlike every station icon: rescue (救援/搜救) LifeBuoy, supply (物資) ShoppingBasket, medical (醫療) Stethoscope, hr (人力) Users; a ticket with no type keeps the burst. `task_type` (rescue, supply, medical, hr) is a field of the two ticket components, listed in `overlays/components.json` (`task_types`), in `maplab_list_components` and checked by `maplab_place_item` like `station_type`; the tooltip is unchanged. The values are the backend's `TASK_TYPES`. (2) **Status by fill, no badge**: a waiting ticket (待處理, 已指派) is a drop filled with the ticket colour and a light icon (`tokens.onKind.ticket` is now white); one in progress (處理中) is a light drop outlined in the ticket colour (`teardrop.outlineWidth`) with the icon in the ticket colour. The two components stay (`teardrop-ticket-urgent` is the waiting one, `teardrop-ticket-in-progress` the other): one component with status and priority fields would have renamed the components and rewritten every saved scene, tool call and test for no gain, and old names load as they were. (3) **Glow by priority**, only for a waiting ticket: `priority` (critical, high, medium, low) is a field of the ticket components (`priorities` in components.json and the list tool, validated by `place_item`); critical glows red (`tokens.glow.critical`, `glow.critical.size` 18, `strength` 0.85, slow pulse on), high amber (`tokens.glow.high`, size 9, strength 0.5, steady); medium, low and every ticket in progress do not glow. `glow.pulsePeriod` and `glow.minOpacity` are shared; `glow.<level>.pulse` is per level (one glow layer per level). A cluster glows with its most urgent waiting ticket (critical over high; `glow.clusters`). A waiting ticket with no priority (placed without one, or in an older scene) is critical, as the one urgent glow was; `tokens.urgent` and `glow.size/strength/pulse` are gone. (4) **Dark map**: `dark` in `overlays/app.json` holds only the settings that differ on a dark basemap (kind fills 20% less saturated and 15% darker, an off-white icon, black shadows, a thin low-contrast ring on the drops and discs, flatter cluster gradients, a glow about 60% as strong and smaller); `withDark` (`style.ts`) lays it over the style, deeply, and everything else is the light value. It is used where the style is read for drawing: in map-lab when the basemap style's name has the word "dark" (the `dark` style), in Storybook when the backdrop is dark. Light and satellite are unchanged. The Design tokens page has a light and a dark column (the dark one writes `dark.tokens.*`); in map-lab's panel, with the dark style active, the Style controls show and write the `dark.` settings (rings and glow sizes too). (5) **Backdrop "all"** in the Storybook toolbar shows a story on light, dark and satellite side by side (`check-stories --backdrop all` takes a picture of all three). Pictures: `docs/screenshots/m-overlays18-{ticket,station,building}-all.png`, `-tokens.png`, `-dark-before.png` (round 17's look) and `-dark-after.png` (`scene-sample.json` on the dark map).

Round 17 pictures: `docs/screenshots/m-overlays17-areas-{light,dark,satellite}.png` (the defaults, with a concave 責任區) and `m-overlays17-areas-fade-02.png` (`fadeEnd` 0.2).

Round 15 pictures: `docs/screenshots/m-overlays15-*.png` (tokens, ticket, station, building, tooltip-pin, tooltip-stack, clusters-z{A,B} (zoom 14 and 16 of `scene-collide`), areas-gradient-{light,dark,satellite}, areas-fade-{0,033}).

Round 14 pictures: `docs/screenshots/m-overlays14-*.png` (storybook-pins, storybook-pins-docs, hover-tooltip, touch-tap, glow-{light,dark,satellite}, areas-{unselected,selected}, guest-z{11,13,15}, guest-stack; scenes `scene-glow`, `scene-areas`, `scene-guest` in `overlays/scenes/`). Round 13 pictures: `docs/screenshots/m-overlays-scene-{light,dark,satellite}.png` (`overlays/scenes/scene-sample.json`), `m-overlays-guest-z{11,13,15}.png` (`overlays/scenes/scene-guest.json`, guest view and grid on), `m-overlays-area-{drawing,editing,invalid}.png`, `m-overlays-jiufen-terrain.png` (`overlays/scenes/scene-jiufen.json`).

**Known limitations.** On 3D terrain the overlays (and the area handles) are draped with the basemap's terrain extension: polygons and cells follow the ground, and markers (icons, text, handles) sit at ground height and are drawn over the slopes in front of them. Placing, moving and drawing use the flat map's pixel-to-position maths and picking is off with terrain (placed items cannot be selected or dragged), so they land tens of pixels from the pointer on a tilted view. An H3 cell's label is at its centre and is not fitted to the cell's size as the app's is. The grid follows the view 150 ms after it rests. The area label is at the middle of the area's bounding box. A drag of a placed item needs the pointer to have rested on it for a moment (the map stops panning while the pointer is over an item). Clustering is supercluster's, not markercluster's.

## Screenshots

With both servers running:

```
cd web && npx pnpm@11.24.0 screenshot --hash 13/23.98/121.60/0/0 --out ../docs/screenshots/m1.png
```

`--hash` is `zoom/lat/lon/bearing/pitch`. `--width` and `--height` set the window size. `--replace "old=>new"` (repeatable) first edits the style text in the sidebar and prints how long the map took to load again. The script uses the installed Chromium (Playwright 1.57, revision 1200) with software WebGL; `--gpu` uses the Mac's GPU instead.

## Tests

```
uv run --project server pytest server/tests -q
cd web && npx pnpm@11.24.0 exec tsc --noEmit && npx pnpm@11.24.0 test
```

## Data sources

| Source | Use | Licence |
|---|---|---|
| [Protomaps basemap build](https://build.protomaps.com/), pinned in `server/config.toml` | Vector tiles, read live with range requests | ODbL, © OpenStreetMap contributors |
| [Overture Maps buildings](https://docs.overturemaps.org/attribution/), pinned in `server/config.toml` | 3D buildings (zoom 15+), read live | ODbL, © OpenStreetMap contributors; the theme also credits Esri Community Maps, Microsoft and Google Open Buildings, see the attribution page |
| [Mapterhorn](https://mapterhorn.com/attribution) planet terrain, pinned by ETag in `server/config.toml` | Elevation tiles (Terrarium, zoom 0–12) for the hillshade | Taiwan: 內政部地政司 20 m DTM (2024), Open Government Data License 1.0; Copernicus GLO-30 (© DLR, Airbus; provided under COPERNICUS by the EU and ESA) |
| [GlobalBuildingAtlas LoD1](https://source.coop/tge-labs/globalbuildingatlas-lod1) (Zhu et al., TUM), built by `pipeline/buildings_gba.py` | 3D buildings with predicted heights, Taiwan | CC BY-NC 4.0 |
| [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) | Glyphs and sprites | Fonts: SIL OFL; sprites: MIT (derived from tangrams/icons) |
