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
    """DELETE /object/{bucket}/{key}. No JSON content-type: storage rejects an empty JSON body.

    A missing object is not an error: a failed ingest already removed its file, and the
    document row must still be deletable afterwards.
    """
    s = get_settings()
    r = httpx.request(
        "DELETE",
        f"{s.supabase_url}/storage/v1/object/{path}",
        headers={
            "apikey": s.supabase_service_role_key,
            "authorization": f"Bearer {s.supabase_service_role_key}",
        },
        timeout=20,
    )
    # Storage reports a missing object as 404, or as 400 with a NoSuchKey / 404 body.
    body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    missing = r.status_code == 404 or str(body.get("statusCode")) == "404" or body.get("code") == "NoSuchKey"
    if not missing:
        r.raise_for_status()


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


def emails_by_id(ids: list[UUID]) -> dict[UUID, str]:
    """Email for each id. Only for labelling rows the caller is already allowed to see."""
    if not ids:
        return {}
    want = {str(i) for i in ids}
    found: dict[UUID, str] = {}
    s = get_settings()
    page = 1
    while True:
        r = httpx.get(
            f"{s.supabase_url}/auth/v1/admin/users",
            headers={
                "apikey": s.supabase_service_role_key,
                "authorization": f"Bearer {s.supabase_service_role_key}",
            },
            params={"page": page, "per_page": 1000},
            timeout=20,
        )
        r.raise_for_status()
        users = r.json().get("users", [])
        for u in users:
            if u["id"] in want:
                found[UUID(u["id"])] = u.get("email") or ""
        want -= {u["id"] for u in users}
        if not want or len(users) < 1000:
            return found
        page += 1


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
