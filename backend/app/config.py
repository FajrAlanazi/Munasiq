"""Settings, read once from the environment or .env. Nothing secret has a default."""
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore", env_ignore_empty=True)

    app_mode: Literal["demo", "live"] = "demo"
    public_url: str = "http://localhost:8000"
    allowed_origins: str = "http://localhost:8000,http://localhost:5173"
    allowed_hosts: str = "localhost,127.0.0.1"
    database_path: Path = ROOT / "data" / "munassiq.db"

    secret_key: SecretStr = SecretStr("")
    coordinator_key: SecretStr = SecretStr("")
    viewer_key: SecretStr = SecretStr("")
    webhook_secret: SecretStr = SecretStr("")

    link_ttl_hours: int = Field(72, ge=1, le=336)
    session_ttl_hours: int = Field(12, ge=1, le=72)
    nudge_cooldown_hours: int = Field(24, ge=1)
    sweep_minutes: int = Field(60, ge=0)

    llm_provider: Literal["demo", "openai", "openrouter", "anthropic"] = "demo"
    llm_model: str = ""
    llm_api_key: SecretStr = SecretStr("")

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: SecretStr = SecretStr("")
    smtp_from: str = ""

    @model_validator(mode="after")
    def refuse_weak_setup(self) -> "Settings":
        """Live mode won't start half-configured, that is better than starting with an open door."""
        if self.app_mode == "live":
            for name in ("secret_key", "coordinator_key"):
                if len(getattr(self, name).get_secret_value()) < 24:
                    raise ValueError(f"{name.upper()} must be at least 24 characters when APP_MODE=live")
            viewer = self.viewer_key.get_secret_value()
            if viewer and len(viewer) < 24:
                raise ValueError("VIEWER_KEY must be at least 24 characters, or empty to disable viewers")
        if self.llm_provider != "demo" and not (self.llm_model and self.llm_api_key.get_secret_value()):
            raise ValueError("LLM_MODEL and LLM_API_KEY are required when LLM_PROVIDER is not demo")
        return self

    @property
    def is_demo(self) -> bool:
        return self.app_mode == "demo"

    @property
    def origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def hosts(self) -> list[str]:
        return [h.strip() for h in self.allowed_hosts.split(",") if h.strip()]

    @property
    def cookie_secure(self) -> bool:
        return self.public_url.startswith("https://")

    def signing_key(self) -> bytes:
        configured = self.secret_key.get_secret_value()
        if configured:
            return configured.encode()
        # demo only: keep a random key next to the db so the audit chain survives restarts
        path = self.database_path.parent / ".demo-secret"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch(mode=0o600)
            path.write_text(secrets.token_hex(32))
        return path.read_text().encode()


@lru_cache
def get_settings() -> Settings:
    return Settings()
