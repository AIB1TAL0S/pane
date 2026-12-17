"""Storage delete must treat an already-missing object as success."""

import httpx
import pytest

from app import security
from app.config import Settings
from app.security import storage_delete

URL = "https://unit-test.supabase.co/storage/v1/object/documents/u1/x/a.pdf"


@pytest.fixture(autouse=True)
def settings(monkeypatch):
    # Never read the project's .env: the URL under test is fixed here.
    fake = Settings(supabase_url="https://unit-test.supabase.co", supabase_service_role_key="test-key")
    monkeypatch.setattr(security, "get_settings", lambda: fake)


def _respond(monkeypatch, *, status: int, body: str | None = None):
    calls: list[str] = []

    def fake_request(method, url, **kwargs):
        assert method == "DELETE"
        calls.append(url)
        headers = {"content-type": "application/json"} if body is not None else {}
        return httpx.Response(status, text=body or "", headers=headers, request=httpx.Request("DELETE", url))

    monkeypatch.setattr(httpx, "request", fake_request)
    return calls


def test_deletes_the_object(monkeypatch):
    calls = _respond(monkeypatch, status=200)
    storage_delete("documents/u1/x/a.pdf")
    assert calls == [URL]


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (404, '{"statusCode":"404","error":"not_found"}'),
        # What Supabase Storage actually returns for a missing key: 400 with a 404 body.
        (400, '{"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}'),
        (400, '{"statusCode": "404", "code": "NoSuchKey"}'),
    ],
)
def test_missing_object_is_not_an_error(monkeypatch, status, body):
    _respond(monkeypatch, status=status, body=body)
    storage_delete("documents/u1/x/a.pdf")


@pytest.mark.parametrize("status", [400, 403, 500])
def test_other_failures_still_raise(monkeypatch, status):
    _respond(monkeypatch, status=status, body='{"message":"boom"}')
    with pytest.raises(httpx.HTTPStatusError):
        storage_delete("documents/u1/x/a.pdf")
