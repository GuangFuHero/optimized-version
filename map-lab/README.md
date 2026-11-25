# map-lab

A prototype for trying a vector basemap in the browser: a PMTiles tile server, deck.gl with tangram.gl on the client, and a sidebar to edit the map style live.

## Run

Two terminals, from `map-lab/`:

```
uv run --project server uvicorn server.main:app --port 18790     # tile server
cd web && npx pnpm@11.24.0 install && npx pnpm@11.24.0 exec vite   # web app on http://localhost:15790
```

Downloaded tiles and glyphs are cached under `data/cache/` (not committed).

## Try it on a phone

Start the tile server as above, but the web app with `dev:lan`:

```
cd web && npx pnpm@11.24.0 dev:lan
```

Find the Mac's address with `ipconfig getifaddr en0` and open `http://<address>:15790` on a phone on the same Wi-Fi. macOS may ask whether to allow incoming connections for node; allow it. Only port 15790 is exposed: the tile server listens on 127.0.0.1 and is reached through Vite's proxy.

Over plain http on a LAN address the page is not a secure context, so the browser offers no WebGPU and the map uses WebGL. Drag two fingers vertically to tilt and twist them to rotate.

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

`--hash` is `zoom/lat/lon/bearing/pitch`. `--replace "old=>new"` (repeatable) first edits the style text in the sidebar and prints how long the map took to load again. The script uses the installed Chromium (Playwright 1.57, revision 1200) with software WebGL; `--gpu` uses the Mac's GPU instead.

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
| [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) | Glyphs and sprites | Fonts: SIL OFL; sprites: MIT (derived from tangrams/icons) |
