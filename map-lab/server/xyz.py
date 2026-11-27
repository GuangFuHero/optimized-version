import asyncio
import hashlib
import ssl

import httpx

from server.reader import Tile, UpstreamError


def relaxed_tls() -> ssl.SSLContext:
    """Python's default context with only the strict X.509 profile off: certificate and hostname checks stay on."""
    context = ssl.create_default_context()
    context.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return context


class XYZReader:
    """Tiles of one XYZ raster service, read by a URL template with {z}, {x} and {y} (in the service's own order)."""

    def __init__(self, template: str, client: httpx.AsyncClient, limiter: asyncio.Semaphore, maxzoom: int, blank: tuple[str, ...]):
        self._template = template
        self._client = client
        self._limiter = limiter
        self._maxzoom = maxzoom
        self._blank = blank

    async def header(self) -> dict:
        return {"min_zoom": 0, "max_zoom": self._maxzoom, "min_lon_e7": -1800000000, "min_lat_e7": -850000000, "max_lon_e7": 1800000000, "max_lat_e7": 850000000}

    async def metadata(self) -> dict:
        return {}

    async def get_tile(self, z: int, x: int, y: int) -> Tile | None:
        """The tile, or None where the service has no picture: past its zoom, a 404, an empty body, or its flat placeholder image."""
        if z > self._maxzoom:
            return None
        async with self._limiter:
            try:
                response = await self._client.get(self._template.format(z=z, x=x, y=y))
            except httpx.HTTPError as exc:
                raise UpstreamError(f"upstream request failed: {exc!r}") from exc
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise UpstreamError(f"upstream answered {response.status_code}")
        content_type = response.headers.get("content-type", "")
        if not response.content or not content_type.startswith("image/") or hashlib.md5(response.content).hexdigest() in self._blank:
            return None
        return Tile(response.content, content_type, None)
