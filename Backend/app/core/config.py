"""Application configuration loaded from environment variables and .env file."""

import os
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def normalise_origin(origin: str) -> str:
    """An origin as it is compared (ADR-327): trimmed, lower-case, without a trailing slash.

    Both the allowlist and the `Origin` a request carries go through this, so the two can only match
    or differ on what actually matters.
    """
    return origin.strip().lower().rstrip("/")


class Settings(BaseSettings):
    """Application settings loaded from environment variables and the .env file."""

    # 資料庫連線字串
    # Docker 內部連線預設: postgresql+asyncpg://postgres:postgres@db:5432/postgres
    # 本地開發連線預設: postgresql+asyncpg://postgres:postgres@localhost:5432/postgres
    SQLALCHEMY_DATABASE_URL: str = os.getenv(
        "SQLALCHEMY_DATABASE_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/postgres"
    )

    # JWT 密鑰
    # 注意：在生產環境中，建議每 90-180 天輪替此密鑰以提高安全性。
    # 正式環境一律從外部 Secret Manager 注入。
    SECRET_KEY: str = os.getenv("SECRET_KEY", "your-secret-key-for-local-dev")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15  # short-lived access token
    REFRESH_TOKEN_EXPIRE_DAYS: int = 14  # refresh token lifetime (Redis TTL)
    # How long a rotated refresh token still yields the token it was rotated into (ADR-330); 0 turns it off.
    REFRESH_REUSE_GRACE_SECONDS: int = 30

    # The browser's sign-in cookies (ADR-326). Every name starts with the prefix — `wg` in production,
    # `wgstg` on staging, `wgdev` on a developer's machine — so no environment reads or clears another's.
    # The default is the developer's, never production's: an environment that forgets to set it cannot end
    # up answering to production's cookies.
    AUTH_COOKIE_PREFIX: str = os.getenv("AUTH_COOKIE_PREFIX", "wgdev")
    # The parent domain of the site and the back office, so one sign-in reaches both (`.wan-guard.com`,
    # on staging too). Empty sends no Domain: the cookie stays on the one host, as on localhost.
    AUTH_COOKIE_DOMAIN: str = os.getenv("AUTH_COOKIE_DOMAIN", "")
    # Deliberately not derived from ENV, which counts as production when unset; a developer serving over
    # plain http sets it to false.
    AUTH_COOKIE_SECURE: bool = True
    # The pages allowed to send a cookie-authenticated write (ADR-327): comma-separated origins. The default
    # names only the two local apps, so an environment that forgets it refuses every such write instead
    # of accepting some it should not.
    AUTH_ALLOWED_ORIGINS: str = os.getenv(
        "AUTH_ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:3001"
    )

    # Redis 連線字串
    # Docker 內部連線預設: redis://redis:6379
    # 本地開發連線預設: redis://localhost:6379
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379")
    # 圖磚快取專用的 Redis（allkeys-lru，與上面的 Redis 分開）
    TILE_REDIS_URL: str = os.getenv("TILE_REDIS_URL", "redis://localhost:6380")
    # 只有 compose 檔會讀（圖磚 Redis 的記憶體上限），應用程式本身用不到
    TILE_REDIS_MAXMEMORY: str | None = None

    EMAIL_PROVIDER: str = os.getenv("EMAIL_PROVIDER", "console")  # console | smtp2go
    EMAIL_FROM: str = os.getenv("EMAIL_FROM", "no-reply@disaster-rescue.local")
    EMAIL_FROM_NAME: str = os.getenv("EMAIL_FROM_NAME", "Disaster Rescue")
    APP_BASE_URL: str = os.getenv("APP_BASE_URL", "http://localhost:3000")

    PHONE_DEFAULT_REGION: str = os.getenv("PHONE_DEFAULT_REGION", "TW")
    OTP_TTL_SECONDS: int = 600  # 10 min, unified email+phone code TTL
    SMS_PROVIDER: str = os.getenv("SMS_PROVIDER", "console")  # console | kotsms
    SMTP2GO_API_KEY: str = os.getenv("SMTP2GO_API_KEY", "")
    # 簡訊王 API 認證用的就是網頁登入的那組帳密（帳號在會員區「基本資料 → 您的帳號名稱」）。
    KOTSMS_USERNAME: str = os.getenv("KOTSMS_USERNAME", "")
    KOTSMS_PASSWORD: str = os.getenv("KOTSMS_PASSWORD", "")

    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")
    # The backend runs the Google and LINE sign-in itself (ADR-331), so the client secrets live here and
    # nowhere else. Left empty, that provider's sign-in is refused at its start.
    GOOGLE_CLIENT_SECRET: str = os.getenv("GOOGLE_CLIENT_SECRET", "")

    LINE_CHANNEL_ID: str = os.getenv("LINE_CHANNEL_ID", "")
    LINE_CHANNEL_SECRET: str = os.getenv("LINE_CHANNEL_SECRET", "")

    # Keys for TGOS 全國門牌位置比對服務 (ADDR) and 坐標回傳門牌服務 (GEO), set only in a .env file.
    # Left empty, every address lookup answers "unavailable".
    TGOS_ADDR_APP_ID: str = os.getenv("TGOS_ADDR_APP_ID", "")
    TGOS_ADDR_API_KEY: str = os.getenv("TGOS_ADDR_API_KEY", "")
    TGOS_GEO_APP_ID: str = os.getenv("TGOS_GEO_APP_ID", "")
    TGOS_GEO_API_KEY: str = os.getenv("TGOS_GEO_API_KEY", "")

    # Sent on every upstream map tile request so tile providers can identify and contact whoever runs
    # this deployment; a deployment of your own sets its own name and contact.
    UPSTREAM_USER_AGENT: str = os.getenv(
        "UPSTREAM_USER_AGENT", "GuangFuHero/1.0 (+https://github.com/GuangFuHero/optimized-version)"
    )

    # Which provider serves the satellite layer: the National Land Surveying and Mapping Center or NASA GIBS.
    SATELLITE_SOURCE: Literal["nlsc", "nasa_gibs"] = os.getenv("SATELLITE_SOURCE", "nlsc")

    # The box (west, south, east, north) the map serves tiles for when the settings row has no bounds. It
    # covers Taiwan with Penghu, Green and Orchid Islands, Kinmen and Matsu.
    MAP_BOUNDS: tuple[float, float, float, float] = (118.13, 21.85, 122.10, 26.40)

    @field_validator("MAP_BOUNDS")
    @classmethod
    def _map_bounds_must_be_a_box(cls, box):
        """The rule of the project settings' bounds CHECK, so a box that fits nothing fails at startup."""
        west, south, east, north = box
        if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
            raise ValueError(
                "MAP_BOUNDS needs lng in -180..180, lat in -90..90, west < east and south < north"
            )
        return box

    # Where a Google or LINE sign-in sends the browser back to: the site's or the back office's own URL,
    # by the `app` it was started for (ADR-331). Local values by default, like APP_BASE_URL.
    SITE_APP_URL: str = os.getenv("SITE_APP_URL", "http://localhost:3000")
    ADMIN_APP_URL: str = os.getenv("ADMIN_APP_URL", "http://localhost:3001")
    # The host each provider is registered to call back, the site's: one redirect URI per provider, for
    # both apps (ADR-331).
    OAUTH_REDIRECT_BASE_URL: str = os.getenv("OAUTH_REDIRECT_BASE_URL", "http://localhost:3000")

    @property
    def allowed_origins(self) -> frozenset[str]:
        """`AUTH_ALLOWED_ORIGINS` as a set, written the way a browser sends `Origin`.

        Kept as a plain string field and split here because pydantic-settings reads a list field from
        the environment as JSON, which would reject a comma-separated value. Entries are filtered after
        `normalise_origin`, so a stray `/` cannot leave an empty origin in the set for a request without
        one to match.
        """
        normalised = (normalise_origin(origin) for origin in self.AUTH_ALLOWED_ORIGINS.split(","))
        return frozenset(origin for origin in normalised if origin)

    @property
    def JWT_SIGNING_KEY(self) -> str:
        """將原始 SECRET_KEY 進行 SHA-256 雜湊，產生更強大的簽名密鑰。"""
        import hashlib

        return hashlib.sha256(self.SECRET_KEY.encode()).hexdigest()

    # 環境設定 (development, testing, staging, production)。未設定時視為 production，開發用的功能預設關閉。
    ENV: str = os.getenv("ENV", "production")

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", case_sensitive=True)


settings = Settings()
