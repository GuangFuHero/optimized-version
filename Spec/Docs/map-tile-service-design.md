# Map Tile Service Design

**Date:** 2026-04-08  
**Status:** Approved  
**Feature:** Map Tile Routes with Redis Cache

---

## Overview

A public tile service for the map: vector and terrain tiles, satellite tiles from NLSC or NASA GIBS, all cached in the tile Redis (7 days by default for satellite). An attribution endpoint returns structured metadata so the frontend can render the satellite credit.

`Backend/Spec/030-vector-map/plan.md` describes the pipeline that reads, caches and serves these tiles.

---

## Routes

```
GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}
GET /api/v1/map/tile/satellite/{z}/{x}/{y}
GET /api/v1/map/attribution/satellite
```

All endpoints are **public** (no JWT required). The satellite tile takes an optional `source` query parameter (`nlsc` or `nasa_gibs`; the map passes the `source` from `/attribution/satellite`), otherwise the `SATELLITE_SOURCE` setting (`nlsc` by default) picks it, and tiles are served only inside the map's bounds (the project settings' box, else `MAP_BOUNDS`, which covers Taiwan, Penghu, Kinmen and Matsu).

---

## Parameters

### Path Parameters

| Param | Type | Values | Notes |
|---|---|---|---|
| `type` | path | `vector`, `terrain` | Validated via enum |
| `source` | path | `basemap`, `buildings`, `contours`, `counties`, `dem` | Must be valid for the given `type` |
| `z` | path | int 0–19 | Standard XYZ zoom level; a source stops at its own deepest zoom |
| `x` | path | int | Tile column |
| `y` | path | int | Tile row |

**Valid type/source combinations:**

| type | allowed sources |
|---|---|
| `vector` | `basemap`, `buildings`, `contours`, `counties` |
| `terrain` | `dem` |

Any other type or source on that route, including `satellite/*` and `road/*`, answers 400; satellite tiles come from `GET /api/v1/map/tile/satellite/{z}/{x}/{y}`, which takes an optional `source` query parameter.

**Validation rules:**
- Invalid `type`/`source` combo → HTTP 400
- `z` outside 0–19 → HTTP 400
- `z` above the source's deepest zoom (12 for `nasa_gibs`, 19 for `nlsc`, and each `vector`/`terrain` source's own) → HTTP 400
- `x` or `y` outside the grid of `z` → HTTP 400
- A `vector`/`terrain` tile with no content, a `contours` or `counties` tile below its first zoom, any tile outside the map's bounds, and, on the satellite route, an NLSC placeholder photo or empty body → HTTP 204 with no body

---

## Upstream Source Registry

Upstream config for the satellite sources (`nasa_gibs` in `tile_proxy.py`, `nlsc` in `vector_tiles.py`):

| source | URL template | Image format | Special headers |
|---|---|---|---|
| `nasa_gibs` | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{date}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png` | `image/png` | none |
| `nlsc` | `https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}` | `image/jpeg` | none |

> Note: every upstream request (tiles and the GIBS dates lookup) sends the User-Agent from the `UPSTREAM_USER_AGENT` setting, by default `GuangFuHero/1.0 (+https://github.com/GuangFuHero/optimized-version)`.  
> Note: `nlsc` is verified with Python's strict X.509 check turned off, because its TWCA root CA has no Subject Key Identifier; the chain and hostname are still verified (same approach as the address lookup).  
> Note: `nasa_gibs` is HLS Sentinel-2 (30 m, native max z12). `{date}` is the second-newest date listed in GIBS's `.../GoogleMapsCompatible_Level12/all/all.xml` (the newest is often still empty, and the list has gaps that GIBS answers with 404), cached in Redis (`tile:nasa_gibs:date`) for an hour and used as the tile's version in its cache key. Each day is one satellite pass, so it can be cloudy and is blank outside the swath. Its tiles are cached for 1 day instead of 7, since the date moves daily and older copies are never read again, and requests past z12 answer 400 without asking GIBS.  
> Note: CARTO and Academia Sinica are not served: CARTO's terms forbid server-side proxying and caching, and Sinica's terms are unconfirmed.

---

## Attribution Endpoint

`GET /attribution/satellite` returns structured metadata for the configured satellite provider (`SATELLITE_SOURCE`), plus the deepest zoom its tiles are served at. Used by the frontend to render the satellite credit.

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
  "notes": "string | null",
  "max_zoom": 12
}
```

`logo_url` is `null` when `requires_logo` is `false`.

### Attribution Data per Source

| source | name | attribution_text | license | commercial_use | requires_logo | logo_url |
|---|---|---|---|---|---|---|
| `nasa_gibs` | NASA GIBS | `Imagery provided by NASA's Global Imagery Browse Services (GIBS), part of NASA's ESDIS (HLS, contains modified Copernicus Sentinel data)` | US Gov Open Data | true | false | null |
| `nlsc` | 內政部國土測繪中心 | `© 內政部國土測繪中心` | 國土測繪圖資服務雲服務使用條款 | true | false | null |

---

## File Structure

```
app/
├── api/v1/
│   ├── api.py                  # register map router
│   └── endpoints/
│       └── map.py              # tile + attribution route handlers
├── core/
│   └── config.py               # add REDIS_URL setting
├── services/
│   ├── tile_proxy.py           # NASA GIBS source settings, attribution, GIBS date lookup
│   └── vector_tiles.py         # tile reading, caching and serving
└── schemas/
    └── map.py                  # AttributionResponse Pydantic model
```

---

## Docker Compose

`docker-compose.yml` runs two Redis services: `redis` for the rest of the app, and the tile Redis for every tile.

The tile Redis has no volume and no persistence, and drops the least recently used tiles when full:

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

`docker-compose.staging.yml` has the same two services with `restart: unless-stopped`, no published ports, 256 MB for `redis`, and 512 MB for the tile Redis.

---

## Error Handling Summary

| Scenario | Response |
|---|---|
| Invalid `type`/`source` combo | HTTP 400 |
| `z` outside 0–19 or above the source's deepest zoom | HTTP 400 |
| Upstream failure on a vector, terrain or satellite tile | Previous copy if there is one, else HTTP 204 |
| Redis unavailable | Bypass cache, fetch upstream directly |

---

## Testing

- **Unit:** attribution lookup and the GIBS date (`test_map.py`); tile reading, caching, bounds and satellite behaviour with a fake upstream (`test_vector_tiles.py`)
- **Integration:** endpoint tests for removed sources (`carto`, `sinica`, `osm`, `eox`) → 400 on the tile route and 404 on the removed attribution route, invalid params → 400
