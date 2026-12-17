"""Per-request connections that run AS the caller, under the caller's RLS."""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager

import psycopg

from .auth import AuthUser, db_claims
from .config import get_settings


@contextmanager
def user_conn(user: AuthUser) -> Generator[psycopg.Connection, None, None]:
    """A transaction-scoped connection with role=authenticated and the caller's claims.

    `SET LOCAL` is reset at commit/rollback, so the pooled connection is never left
    impersonating a user. Every query inside runs under the caller's RLS policies.
    """
    with psycopg.connect(get_settings().supabase_db_url) as conn:
        with conn.cursor() as cur:
            cur.execute("set local role authenticated")
            cur.execute("select set_config('request.jwt.claims', %s, true)", (db_claims(user),))
        yield conn
