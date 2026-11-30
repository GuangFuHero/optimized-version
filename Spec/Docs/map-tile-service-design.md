# Map Tile Service Design

**Date:** 2026-04-08  
**Status:** Approved  
**Feature:** Satellite & Road Map Tile Proxy with Redis Cache

---

## Overview

A public tile proxy service that fetches map tiles from upstream sources (satellite and road), caches them in Redis (7 days by default), and returns them to the frontend. An attribution endpoint returns structured metadata so the frontend can render correct attribution per source.

Vector, terrain and source-free satellite tiles (below) use a separate pipeline with its own cache, the tile Redis; `Backend/Spec/030-vector-map/plan.md` describes it. The rest of this document describes the `satellite/{source}` and `road/osm` routes.

---

## Routes

```
GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}
GET /api/v1/map/attribution/{type}/{source}
GET /api/v1/map/tile/satellite/{z}/{x}/{y}
GET /api/v1/map/attribution/satellite
```

All endpoints are **public** (no JWT required). The last two do not name a source: the `SATELLITE_SOURCE` setting (`nlsc` by default, or `nasa_gibs`) picks it, and tiles are served only for Taiwan, Penghu, Kinmen and Matsu.

---

## Parameters

### Path Parameters

| Param | Type | Values | Notes |
|---|---|---|---|
| `type` | path | `satellite`, `road`, `vector`, `terrain` | Validated via enum |
| `source` | path | `nasa_gibs`, `eox`, `nlsc`, `osm`, `basemap`, `buildings`, `contours`, `counties`, `dem` | Must be valid for the given `type` |
| `z` | path | int 0–19 | Standard XYZ zoom level; a `vector` or `terrain` source stops at its own deepest zoom |
| `x` | path | int | Tile column |
| `y` | path | int | Tile row |

**Valid type/source combinations:**

| type | allowed sources |
|---|---|
| `satellite` | `nasa_gibs`, `eox`, `nlsc` |
| `road` | `osm` |
| `vector` | `basemap`, `buildings`, `contours`, `counties` |
| `terrain` | `dem` |

**Validation rules:**
- Invalid `type`/`source` combo → HTTP 400
- `z` outside 0–19 → HTTP 400
- `z` above the source's deepest zoom (`vector`/`terrain` sources, and `nasa_gibs` on the source-free satellite route) → HTTP 400
- `x` or `y` outside the grid of `z` (`vector`/`terrain` sources and the source-free satellite route) → HTTP 400
- A `vector`/`terrain` tile with no content, a `contours` or `counties` tile below its first zoom, and a source-free satellite tile outside Taiwan → HTTP 204 with no body

`vector` and `terrain` tiles are sent as stored, gzip-compressed vector tiles with `Content-Encoding: gzip` or WebP elevation tiles, without browser caching headers. `Backend/Spec/030-vector-map/plan.md` lists their upstream sources and zoom ranges.

---

## Upstream Source Registry

Static config mapping `(type, source)` to upstream URL template:

| source | URL template | Image format | Special headers |
|---|---|---|---|
| `nasa_gibs` | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{date}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png` | `image/png` | none |
| `eox` | `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg` | `image/jpeg` | none |
| `nlsc` | `https://wmts.nlsc.gov.tw/wmts/PHOTO_MIX/default/EPSG:3857/{z}/{y}/{x}` | `image/jpeg` | none |
| `osm` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | `image/png` | `Referer` (origin only) |

> Note: every upstream request (tiles and the GIBS dates lookup) sends the User-Agent from the `UPSTREAM_USER_AGENT` setting, by default `GuangFuHero/1.0 (+https://github.com/GuangFuHero/optimized-version)`.  
> Note: `osm` follows the OSM Foundation tile usage policy: it passes on the browser's `Referer` cut to its origin (as a browser sends it cross-origin by default), and caches each tile for the upstream `Cache-Control: max-age` or `Expires`, or 7 days when neither is sent.  
> Note: `nlsc` is verified with Python's strict X.509 check turned off, because its TWCA root CA has no Subject Key Identifier; the chain and hostname are still verified (same approach as the address lookup).  
> Note: `nasa_gibs` is HLS Sentinel-2 (30 m, native max z12). `{date}` is the second-newest date listed in GIBS's `.../GoogleMapsCompatible_Level12/all/all.xml` (the newest is often still empty, and the list has gaps that GIBS answers with 404), cached in Redis (`tile:nasa_gibs:date`) for an hour and included in the tile cache key. Each day is one satellite pass, so it can be cloudy and is blank outside the swath. Its tiles are cached for 1 day instead of 7, since the date moves daily and older copies are never read again, and requests past z12 return the blank tile without asking GIBS.  
> Note: CARTO and Academia Sinica are not served: CARTO's terms forbid server-side proxying and caching, and Sinica's terms are unconfirmed.

---

## Tile Endpoint Behaviour

### Cache Key

The `satellite/{source}` and `road/osm` routes use a single unified key format:

```
tile:{source}:{type}:{sorted_params}:{z}:{x}:{y}
```

`{sorted_params}` is a comma-separated string of `key=value` pairs sorted alphabetically by key. When no query params are provided, `{sorted_params}` is `_`. `nasa_gibs` adds its resolved `date` as a param.

Examples:
```
tile:nasa_gibs:satellite:date=2026-10-21:10:123:456
tile:eox:satellite:_:10:123:456
```

Sorting params before building the key ensures the same params in any order resolve to the same cache entry.

### Cache Hit
1. Build Redis key
2. Read hash fields `data` (bytes) and `ct` (Content-Type string) from Redis
3. Return bytes with correct `Content-Type` header

### Cache Miss
1. Look up upstream URL template, substitute `{z}`, `{x}`, `{y}` (and `{date}` for nasa_gibs)
2. Fetch upstream with `httpx` (async), timeout 10s, include any required headers
3. On success: store in Redis hash, set the source's TTL (604800s, 86400s for `nasa_gibs`, the upstream caching headers for `osm`), return tile
4. On error (timeout, 4xx, 5xx): return **blank tile** (1×1 transparent PNG)

### Redis Down
- Bypass cache entirely, fetch upstream directly
- Degrade gracefully — do not raise 500

### Tile Redis (new types)
`vector`, `terrain` and the source-free satellite route keep tiles in the separate tile Redis as a record per tile (`tile:{source}:{version}:{z}/{x}/{y}`) pointing at a content-addressed `blob:{sha}`. They never write to the shared Redis. When upstream fails they serve the previous version's copy, or an empty tile (204).

### Blank Tile
A hardcoded 1×1 transparent PNG constant (67 bytes) in `tile_proxy.py`. No filesystem read required.

---

## Redis Cache Structure

Each tile is stored as a Redis hash using the unified key format:

```
HSET tile:{source}:{type}:{sorted_params}:{z}:{x}:{y}  data <bytes>  ct "image/jpeg"
EXPIRE tile:{source}:{type}:{sorted_params}:{z}:{x}:{y}  604800   # 86400 for nasa_gibs; upstream max-age or Expires for osm
```

`{sorted_params}` is `_` when no query params are provided.

TTL: **7 days (604800 seconds)**; `nasa_gibs` **1 day (86400 seconds)**; `osm` as long as its `Cache-Control: max-age` or `Expires` says, **7 days** when neither is sent  
Eviction: none. This is the shared Redis, which also holds sign-in data and is configured `noeviction`, so a tile leaves it only when its TTL ends.

---

## Attribution Endpoint

Returns structured metadata for a given `type`/`source` combination. Used by the frontend to render map attribution correctly.

### Response Schema

```json
{
  "source": "string",
  "type": "string",
  "name": "string",
  "license": "string",
  "attribution_text": "string",
  "attribution_url": "string",
  "image_format": "string",
  "commercial_use": true,
  "requires_logo": false,
  "logo_url": "string | null",
  "notes": "string | null"
}
```

`logo_url` is `null` when `requires_logo` is `false`.

`GET /attribution/satellite` returns the entry of the source that `SATELLITE_SOURCE` picks.

### Attribution Data per Source

| source | name | attribution_text | license | commercial_use | requires_logo | logo_url |
|---|---|---|---|---|---|---|
| `nasa_gibs` | NASA GIBS | `Imagery provided by NASA's Global Imagery Browse Services (GIBS), part of NASA's ESDIS (HLS, contains modified Copernicus Sentinel data)` | US Gov Open Data | true | false | null |
| `eox` | EOxCloudless | `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)` | CC BY-NC-SA 4.0 | false | false | null |
| `nlsc` | 內政部國土測繪中心 | `© 內政部國土測繪中心` | 國土測繪圖資服務雲服務使用條款 | true | false | null |
| `osm` | OpenStreetMap | `© OpenStreetMap contributors` | ODbL | true | false | null |

---

## File Structure

```
app/
├── api/v1/
│   ├── api.py                  # register map router
│   └── endpoints/
│       └── map.py              # tile + attribution route handlers
├── core/
│   └── config.py               # add REDIS_URL, TILE_REDIS_URL and SATELLITE_SOURCE settings
├── services/
│   ├── tile_proxy.py           # upstream fetch + Redis cache logic + blank tile constant
│   ├── vector_tiles.py         # tile Redis pipeline: versions, PMTiles reads, records and blobs, satellite route
│   ├── contour_tiles.py        # contour lines traced from elevation tiles
│   └── county_tiles.py         # county lines queried with DuckDB and encoded
└── schemas/
    └── map.py                  # AttributionResponse Pydantic model
```

---

## Docker Compose

`docker-compose.yml` runs two Redis services. The shared one keeps sign-in data and the cache of the `satellite/{source}` and `road/osm` routes, so it persists and never evicts:

```yaml
redis:
  image: redis:7-alpine
  command: redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy noeviction
  ports:
    - "6379:6379"
```

The tile Redis holds the tiles of the new types. It has no volume and no persistence, and drops the least recently used tiles when full:

```yaml
tile-redis:
  image: redis:7-alpine
  command: redis-server --appendonly no --save "" --maxmemory ${TILE_REDIS_MAXMEMORY:-1gb} --maxmemory-policy allkeys-lru
  ports:
    - "6380:6379"
```

The app service environment names both:

```yaml
environment:
  REDIS_URL: redis://redis:6379
  TILE_REDIS_URL: redis://tile-redis:6379
```

`docker-compose.staging.yml` has the same two services with `restart: unless-stopped`, no published ports, and 256 MB for the shared Redis.

---

## Error Handling Summary

| Scenario | Response |
|---|---|
| Invalid `type`/`source` combo | HTTP 400 |
| `z` outside 0–19 | HTTP 400 |
| Upstream timeout / 5xx | 1×1 transparent PNG, `Content-Type: image/png` |
| Upstream 404 | 1×1 transparent PNG, `Content-Type: image/png` |
| `z` above the deepest zoom of a `vector`/`terrain` source or of the configured satellite source, or `x`/`y` outside the grid | HTTP 400 |
| Upstream failure for a `vector`/`terrain` tile or on the source-free satellite route | The previous copy if there is one, else HTTP 204 |
| Empty tile, or a source-free satellite tile outside Taiwan | HTTP 204 |
| Redis unavailable | Bypass cache, fetch upstream directly |

---

## Testing

- **Unit:** `tile_proxy.py` with mocked Redis + mocked `httpx` — test cache hit, cache miss, upstream error → blank tile, Redis down → passthrough, `osm` TTL from upstream caching headers and `Referer` origin
- **Integration:** endpoint tests for valid tile request, removed sources (`carto`, `sinica`) → 400, invalid params → 400, upstream error → blank PNG response, attribution response shape
