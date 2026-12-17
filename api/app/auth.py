"""Verify Supabase bearer JWTs. The token is the only trusted identity input."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from uuid import UUID

import httpx
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import get_settings

_bearer = HTTPBearer(auto_error=False)
# Local stacks sign ES256; hosted projects sign RS256. Key is chosen by `kid`.
ALGORITHMS = ["ES256", "RS256"]

_cache: dict[str, tuple[float, dict]] = {}


def _jwks(issuer: str) -> dict:
    """Signing keys for an issuer, cached 10 minutes."""
    hit = _cache.get(issuer)
    if hit and time.monotonic() - hit[0] < 600:
        return hit[1]
    r = httpx.get(issuer.rstrip("/") + "/.well-known/jwks.json", timeout=10)
    r.raise_for_status()
    keys = {k["kid"]: k for k in r.json()["keys"]}
    _cache[issuer] = (time.monotonic(), keys)
    return keys


@dataclass(frozen=True)
class AuthUser:
    id: UUID  # typed: psycopg must send uuid parameters as uuid, or RLS uuid = text comparisons fail
    email: str | None
    claims: dict


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> AuthUser:
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    issuer = get_settings().supabase_url.rstrip("/") + "/auth/v1"
    try:
        header = jwt.get_unverified_header(creds.credentials)
        key = _jwks(issuer).get(header.get("kid", ""))
        if key is None:
            _cache.pop(issuer, None)
            key = _jwks(issuer).get(header.get("kid", ""))
        if key is None:
            raise jwt.InvalidKeyError("unknown kid")
        # JWKS gives a JWK dict; PyJWK resolves it to a verifiable key (EC or RSA).
        key = jwt.PyJWK(key).key
        claims = jwt.decode(
            creds.credentials,
            key,
            algorithms=ALGORITHMS,
            audience="authenticated",
            issuer=issuer,
            options={"require": ["exp", "sub"]},
        )
    except (jwt.PyJWTError, httpx.HTTPError, KeyError) as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, f"Invalid token: {e}") from e
    return AuthUser(id=UUID(claims["sub"]), email=claims.get("email"), claims=claims)


def db_claims(user: AuthUser) -> str:
    """The `request.jwt.claims` value: makes Postgres apply the caller's RLS."""
    return json.dumps({**user.claims, "role": "authenticated"})
