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

Over plain http on a LAN address the page is not a secure context, so the browser offers no WebGPU and the map uses WebGL 2; the readout says so (see "Graphics"). Drag two fingers vertically to tilt and twist them to rotate.

## Working with the supervisor

Everything lives under `data/live/` (not committed):

- `state.json`: what the browser shows, written about a second after the last change. It holds the view, active style, the editor's full text (even unsaved or invalid) with its problems, buildings source, layer visibility, terrain, sample areas, graphics (`backend` is the API in use, and `gpu` is `{requested, backend, fallback}`), canvas size, device (`phone` at 700 px wide or less, else `desktop`) and whether the editor has unsaved edits. The last tab to change wins.
- `snapshots/<UTC time>-<device>.png` and `.json`: written by the **Share view** button (with an optional note). The PNG is exactly what the map canvas shows, at device resolution; the JSON has the state, the note and the server time. `latest.png` and `latest.json` copy the newest pair.

### The MCP server

`server/mcp_server.py` is a stdio MCP server (the Python `mcp` SDK, in the server project so it shares its `uv` environment) that gives the supervisor these tools through the map-lab server's HTTP API; only `maplab_render` also needs the web app. After the branch is merged, register it once:

```
claude mcp add maplab -- uv run --directory /Users/hsunchao/.herdr/worktrees/optimized-version/exp-map-lab/map-lab --project server python -m server.mcp_server --api http://localhost:18790 --web http://localhost:15790/
```

(`--api` and `--web` also come from `MAPLAB_API` and `MAPLAB_WEB`; `--gpu` renders with the Mac's GPU.) Read-only tools: `maplab_get_state` (what the tab shows; the editor text only when it differs from the saved style), `maplab_list_snapshots`, `maplab_get_snapshot` (the PNG with its note and state), `maplab_list_styles`, `maplab_get_style` and `maplab_render` (a headless picture of any view, style, building source, layer toggles, terrain and graphics API (`gpu`: `webgpu` or `webgl`; the text says which one drew it), from the tab's current state by default; it touches neither the tab nor a style file). Tools that change what HC sees: `maplab_set_layer_property`, `maplab_put_style` and `maplab_undo_style` write a style file, which reaches the open tab (or its "Style changed on disk" banner), and `maplab_goto` moves the map. Writes are validated first, with the sidebar's own validator (`web/scripts/validate-style.ts`), and an invalid style is refused; properties tangram.gl does not draw come back as warnings. The server keeps the file each write replaces under `data/live/style-history/` (HC's Save included), and undo restores them one by one.

`python -m server.check_mcp --api http://localhost:18791 --web http://localhost:15791/` (from `map-lab/`, with one tab open) calls every tool against a running stack and saves the pictures under `data/mcp-check/`.

By hand, from `map-lab/`:

```
cat data/live/state.json
curl -X PUT localhost:18790/live/goto -H 'content-type: application/json' -d '{"zoom": 15, "latitude": 23.98, "longitude": 121.6, "bearing": 0, "pitch": 45}'
cd web && npx pnpm@11.24.0 render ../data/live/latest.json /tmp/out.png
```

`render <state.json> <out.png>` takes `--style <file>` (draw that file instead of the state's editor text), `--width`/`--height` (default: the state's canvas plus the sidebar), `--url` (default `http://localhost:15790/`), `--gpu` (the Mac's GPU instead of SwiftShader), `--backend webgpu|webgl` (the app's `?gpu=` choice; default `auto`; `webgpu` implies `--gpu`) and `--page` (save the whole page, readout included, instead of the canvas). It exits non-zero and lists the problems when the editor text is invalid; use `--style` then. It saves only the map canvas and prints the graphics backend it got. Render and screenshot runs cannot reach `/live/*`, so they never overwrite `state.json` or receive `goto`.

`goto` takes zoom 0–22, latitude ±85, longitude ±180, bearing and pitch 0–60, and answers how many browsers received it. Editing `styles/<name>.json` on disk reaches the open browsers too: a tab whose editor has no unsaved edits loads the new text, otherwise it shows a "Style changed on disk" banner (Load / Keep mine).

## 3D terrain

The sidebar's "3D terrain" checkbox lifts the ground: deck.gl's `TerrainLayer` draws the Mapterhorn elevation tiles as a mesh, and the basemap is draped on it, so the hills rise and the 3D buildings stand on the slope they are built on. The slider scales the ground's height from 1× to 3×; building heights stay real. Both apply at once, they are not style edits. With the checkbox off the app draws exactly the flat map, with no terrain layer. The camera orbits the ground under the view centre, whose height is read from the elevation tile there. The checkbox is not in the URL hash.

It works on WebGL 2 only (see "Graphics" for WebGPU). tangram.gl has no terrain support, so `web/src/terrainLayers.ts` copies the layers it builds with deck.gl's terrain extension added. Known limits:

- While terrain is on, deck.gl redraws every frame even when nothing moves, because the draped layers read the view each frame. Expect a steady GPU load, and a lower frame rate than the flat map (`pnpm measure-fps` compares them).
- Label placement was written for the flat map: with terrain more labels show than on the flat map and neighbours can overlap.
- Elevation tiles stop at zoom 12 (about 38 m a pixel), so slopes look faceted at zoom 15 and deeper.
- The draped map is sampled from a texture, so it is slightly softer than the flat map at a low pitch.

`pnpm screenshot` takes `--terrain` and `--exaggeration` and drives the sidebar like a person would; `render` does the same for a saved state.

## Graphics: WebGPU or WebGL 2

The sidebar's **Graphics** switch (Auto / WebGPU / WebGL2) is the `gpu` query parameter: `?gpu=webgpu`, `?gpu=webgl`, none for Auto. The `#zoom/lat/lon/bearing/pitch` hash is unchanged. Choosing another value reloads the page (the view is in the hash; unsaved editor text asks for confirmation first).

- **What runs.** WebGPU runs only when the browser has `navigator.gpu` and gives an adapter *and* the device can be created; otherwise the app uses WebGL 2 and says why. The readout, the sidebar and the live state (`backend`, and `gpu: {requested, backend, fallback}`) report the device that was created, not the choice: e.g. `webgl2 (WebGPU unavailable: not a secure context)`.
- **Auto is WebGL 2 for now** (`AUTO_USES_WEBGPU` in `web/src/gpu.ts`): the flat basemap does not draw correctly on WebGPU (below), so Auto does not pick it. `?gpu=webgpu` still does.
- **On a phone over http** the page is not a secure context, so `navigator.gpu` is missing and the readout shows `webgl2 (WebGPU unavailable: not a secure context)` whatever the choice. A browser without a GPU adapter (SwiftShader) shows `WebGPU unavailable: no GPU adapter`.
- **Headless runs.** `render`, `measure-fps` and `check-webgpu` take `--backend webgpu|webgl`; `webgpu` needs the real GPU (SwiftShader has no adapter) and no extra Chromium flag.

### WebGPU test results

Desktop Chromium with the Apple M4 GPU (`web/scripts/check-webgpu.ts`, `--backend webgpu`, deck.gl 9.4 and tangram.gl as published; nothing patched). Most items also log `luma.gl: Illegal parameter depthTest in WebGPU` once or more, which did not stop drawing.

| Item | Result |
|---|---|
| Flat basemap, whole `light` style | **Broken**: the tab crashes about a second after the first frame. The line layers' shader does not compile (`Error while parsing WGSL: :762:1 error: unexpected token`, in `instanceDashArrays`); a style with only line layers crashes the same way. |
| Fills and background only | Works, flat and tilted to 60° (at a pitch above 60°, outside deck.gl's range, nothing is drawn). |
| Labels | Works, flat and tilted. |
| 3D buildings (fill-extrusion) | Works when the style has no line layers; with the whole style the tab crashes as above. |
| Hillshade | **Broken**: draws nothing (no error beyond the depth-test message). |
| Terrain mesh (no basemap layers) | Works: the shaded relief is drawn. |
| Draped basemap | **Not supported**: `Error while parsing WGSL: :983:5 error: unresolved value 'terrain'` (deck.gl's terrain extension has no WGSL); the page shows luma.gl's shader-error overlay (`docs/screenshots/m6-webgpu-terrain.png`). |
| Buildings standing on terrain | **Not supported**: the same error (the whole style also crashes). |
| Sample areas, flat | Works, under the labels. |
| Sample areas, draped | **Not supported**: the same `terrain` error. |
| Share view snapshot | Works: the PNG holds what the canvas shows. |

`docs/screenshots/m6-webgpu-flat.png` is WebGPU with the `light` style minus its line layers, so roads are missing. `m6-webgl-terrain.png` is the same view on WebGL 2 with terrain on.

### Frame rate

`pnpm measure-fps --gpu --backend <webgl|webgpu> [--style file]`: 1280×800, Apple M4 GPU, the Hualien view at zoom 14 tilted 60°, rotated by dragging for 4 s, sample areas on. "p95 frame time (= 5th-percentile fps)" is the frame time that 95% of frames beat. Every row that reaches 60 fps is capped by the display's 60 Hz refresh (the median is 16.7 ms), so it shows only that the GPU kept up.

| Backend, style | Terrain off: fps, median, p95 | Terrain on: fps, median, p95 |
|---|---|---|
| WebGL 2, `light` | 57.9, 16.7 ms, 17.5 ms | 17.5, 50.1 ms, 66.9 ms |
| WebGL 2, `light` without line layers | 60.0, 16.7 ms, 17.4 ms | 60.0, 16.7 ms, 17.3 ms |
| WebGPU, `light` without line layers | 53.3, 16.7 ms, 17.6 ms | not supported (`unresolved value 'terrain'`) |
| WebGPU, `light` | not supported (the tab crashes) | not supported |

Taking the line layers out lifts WebGL 2 with terrain from 17.5 fps to the 60 fps cap. The WebGPU run has the same median and p95 as WebGL 2 but a lower average rate (53.3 fps).

## Sample areas

The sidebar's **Sample areas (made-up)** checkbox (default on) draws one deck.gl `GeoJsonLayer` of three made-up polygons, one around Guangfu and two around Hualien City, from `web/src/sample-areas.json`. They are test data, not real boundaries: every feature has `sample: true` and a "made-up sample area" note, and the credit line "Sample areas: made-up test data" shows while the layer is on. The checkbox is in the live state (`sampleAreas`) and `render` replays it.

- **Under the labels.** tangram.gl draws its labels as sublayers of `BasemapLayer`, so a separate deck.gl layer would sit over all of them. `web/src/underLabels.ts` subclasses `BasemapLayer` and inserts the layer into the sublayer list just before the first label layer (`MVTLabelLayer`); shapes listed after the first label, if a style has any, still draw over the areas.
- **On terrain** the same layer gets deck.gl's `_TerrainExtension` (draped), like the basemap, so it lies on the ground. On WebGPU this is not supported (above).

## Styles

`styles/*.json` are generated from the Protomaps flavors in `web/scripts/style.ts`; the sidebar can also edit and save them.

```
cd web && npx pnpm@11.24.0 gen:style
```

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
