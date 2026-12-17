from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# api/app/config.py → repo root. Works from any cwd and inside Docker (env vars win anyway).
ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    supabase_url: str
    supabase_db_url: str
    supabase_service_role_key: str

    # Any OpenAI-compatible provider: set base_url + key + model names.
    openai_api_key: str
    openai_base_url: str = "https://api.openai.com/v1"
    embedding_model: str = "text-embedding-3-small"
    embedding_dimensions: int = 1536
    chat_model: str = "gpt-4o-mini"

    # Optional. Absent → retrieval is fused-only, no rerank.
    jina_api_key: str | None = None
    jina_rerank_model: str = "jina-reranker-v2-base-multilingual"

    cors_origins: str = "http://localhost:3000"
    # Optional. Matches origins the fixed list can't: every Vercel deployment gets a
    # new host, so previews need a pattern (e.g. r"https://.*\.vercel\.app").
    cors_origin_regex: str | None = None


@lru_cache
def get_settings() -> Settings:
    return Settings()
