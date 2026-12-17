"""Service-role operations. Only for Storage and user lookup — never for rows."""

from __future__ import annotations

from uuid import UUID

import httpx

from .config import get_settings


def storage_download(path: str) -> bytes:
    s = get_settings()
    r = httpx.get(
        f"{s.supabase_url}/storage/v1/object/{path}",
        headers={
            "apikey": s.supabase_service_role_key,
            "authorization": f"Bearer {s.supabase_service_role_key}",
        },
        timeout=60,
    )
    r.raise_for_status()
    return r.content


def storage_delete(path: str) -> None:
    """DELETE /object/{bucket}/{key}. No JSON content-type: storage rejects an empty JSON body."""
    s = get_settings()
    httpx.request(
        "DELETE",
        f"{s.supabase_url}/storage/v1/object/{path}",
        headers={
            "apikey": s.supabase_service_role_key,
            "authorization": f"Bearer {s.supabase_service_role_key}",
        },
        timeout=20,
    ).raise_for_status()


def storage_signed_url(path: str, seconds: int = 600) -> str:
    """Signed URL for a stored object. Caller must already hold a document_access row."""
    s = get_settings()
    r = httpx.post(
        f"{s.supabase_url}/storage/v1/object/sign/{path}",
        headers={
            "apikey": s.supabase_service_role_key,
            "authorization": f"Bearer {s.supabase_service_role_key}",
        },
        json={"expiresIn": seconds},
        timeout=20,
    )
    r.raise_for_status()
    return f"{s.supabase_url}/storage/v1{r.json()['signedURL']}"


def user_id_by_email(email: str) -> UUID | None:
    s = get_settings()
    r = httpx.get(
        f"{s.supabase_url}/auth/v1/admin/users",
        headers={
            "apikey": s.supabase_service_role_key,
            "authorization": f"Bearer {s.supabase_service_role_key}",
        },
        params={"page": 1, "per_page": 1000},
        timeout=20,
    )
    r.raise_for_status()
    for u in r.json().get("users", []):
        if (u.get("email") or "").lower() == email.lower():
            return UUID(u["id"])
    return None
