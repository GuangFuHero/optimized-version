import tomllib
from dataclasses import dataclass
from pathlib import Path

LAB_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Source:
    name: str
    version: str
    location: str  # http(s) URL or absolute file path
    etag: str | None = None  # expected ETag of an unversioned remote file
    hint: str | None = None  # what to do when the source cannot be read, e.g. a build command
    maxzoom: int | None = None  # an XYZ raster service's deepest zoom (its location is a URL template)
    blank: tuple[str, ...] = ()  # MD5 of the placeholder images an XYZ service sends where it has no picture
    relax_x509_strict: bool = False  # accept a certificate the strict X.509 profile rejects; it is still verified


@dataclass(frozen=True)
class Config:
    sources: dict[str, Source]
    cache_dir: Path
    styles_dir: Path
    live_dir: Path
    upstream_concurrency: int
    user_agent: str
    overlays_dir: Path | None = None  # the map overlays' style file; beside `styles_dir` when unset


def load_config(path: Path = LAB_ROOT / "server" / "config.toml") -> Config:
    raw = tomllib.loads(path.read_text())
    sources = {}
    for name, entry in raw["sources"].items():
        if "url" in entry:
            location = entry["url"]
        else:
            location = str(LAB_ROOT / entry["path"])
        sources[name] = Source(
            name,
            str(entry["version"]),
            location,
            entry.get("etag"),
            entry.get("hint"),
            entry.get("maxzoom"),
            tuple(entry.get("blank", ())),
            entry.get("relax_x509_strict", False),
        )
    return Config(
        sources=sources,
        cache_dir=LAB_ROOT / raw["cache_dir"],
        styles_dir=LAB_ROOT / raw["styles_dir"],
        live_dir=LAB_ROOT / raw["live_dir"],
        upstream_concurrency=raw["upstream_concurrency"],
        user_agent=raw["user_agent"],
        overlays_dir=LAB_ROOT / raw["overlays_dir"],
    )
