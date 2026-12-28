from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "AUST Innovation & Startup Development Ecosystem"
    app_env: str = "development"
    debug: bool = True
    api_v1_prefix: str = "/api/v1"
    web_url: str = "http://localhost:3000"
    cors_origins: str = "http://localhost:3000,http://localhost:8081,http://localhost:19006"

    secret_key: str = "dev-only-secret-change-me-in-production-0000000000000000"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 14
    encryption_key: str = ""
    bcrypt_rounds: int = 12
    require_mfa_for_privileged: bool = False
    rate_limit_enabled: bool = True
    rate_limit_per_minute: int = 240

    database_url: str = "sqlite:///./var/aust_dev.db"
    redis_url: str = ""

    storage_backend: str = "local"
    storage_dir: str = "./var/storage"
    max_upload_mb: int = 25
    s3_endpoint_url: str = ""
    s3_region: str = "us-east-1"
    s3_bucket: str = "aust-uploads"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""

    eager_jobs: bool = True

    ai_default_provider: str = "local"
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_default_model: str = "openai/gpt-4o-mini"
    ai_daily_token_limit_per_user: int = 60000
    ai_monthly_token_budget: int = 5000000
    qdrant_url: str = ""
    qdrant_api_key: str = ""

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "AUST Innovation <no-reply@aust.edu.ng>"
    smtp_use_tls: bool = True

    push_provider: str = "none"
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"

    first_admin_email: str = "admin@aust.edu.ng"
    first_admin_password: str = ""
    first_admin_name: str = "System Administrator"

    sis_provider: str = "none"
    sis_base_url: str = ""
    sis_api_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in {"production", "prod"}

    @property
    def storage_path(self) -> Path:
        return Path(self.storage_dir).expanduser().resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()
