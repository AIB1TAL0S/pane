"""Check the configured LLM provider with the same calls the API makes.

`/api/health` only proves the process is up. Chat and ingest both fail on the
first provider call when the key is wrong, and that shows up as a bare 500. This
makes the real call and names the cause.

    uv run --directory api python ../scripts/check_llm.py

Costs one embedding request and one short chat completion. Writes nothing to the
database. Exit status is non-zero when either call fails.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "api"))

from app.config import get_settings  # noqa: E402
from app.ingest import embed  # noqa: E402


def classify(exc: Exception) -> str:
    """Turn a provider error into the sentence a person needs."""
    status = getattr(exc, "status_code", None)
    body = getattr(exc, "body", None)
    err = body.get("error", {}) if isinstance(body, dict) else {}
    err = err if isinstance(err, dict) else {}
    if status == 401 or "auth" in str(err.get("type", "")) or "api key" in str(exc).lower():
        return (
            "REJECTED KEY: the provider does not accept OPENAI_API_KEY. "
            "The API is up but chat and ingest return 500."
        )
    if status == 404 or "model" in str(err.get("code", "")):
        return f"MODEL NOT FOUND on {get_settings().openai_base_url}. Check EMBEDDING_MODEL / CHAT_MODEL."
    return f"PROVIDER ERROR (HTTP {status}): {exc}"


def main() -> int:
    s = get_settings()
    print(f"base_url          {s.openai_base_url}")
    print(f"embedding_model   {s.embedding_model}  dims={s.embedding_dimensions}")
    print(f"chat_model        {s.chat_model}")
    print(f"key               {'len=' + str(len(s.openai_api_key))} (not printed)")

    failures = 0
    try:
        vec = embed(["ping"])[0]
        ok = len(vec) == s.embedding_dimensions
        print(f"embeddings        {'ok' if ok else 'WRONG DIMENSION'} ({len(vec)} dims)")
        failures += not ok
    except Exception as e:  # noqa: BLE001 - the point is to report whatever the provider said
        print(f"embeddings        FAILED  {classify(e)}")
        failures += 1

    from openai import OpenAI, OpenAIError

    try:
        client = OpenAI(api_key=s.openai_api_key, base_url=s.openai_base_url)
        client.chat.completions.create(
            model=s.chat_model, messages=[{"role": "user", "content": "Say ok."}], max_tokens=5
        )
        print("chat completion   ok")
    except OpenAIError as e:
        print(f"chat completion   FAILED  {classify(e)}")
        failures += 1

    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
