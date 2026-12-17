from app.search import Hit, rerank, rrf


def test_rrf_prefers_items_in_both_lists():
    s = rrf([["a", "b", "c"], ["c", "d", "a"]])
    # items in both lists beat single-list items; c and a are symmetric (3+1 vs 1+3) → exact tie
    assert s["c"] == s["a"] > s["b"] == s["d"]


def test_rrf_k60_matches_reference():
    s = rrf([["a"], ["a"]], k=60)
    assert abs(s["a"] - 2 / 61) < 1e-12


def test_rrf_empty():
    assert rrf([[], []]) == {}


def test_rerank_without_key_is_passthrough(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings, "__wrapped__", None) if False else None
    get_settings.cache_clear()
    monkeypatch.setenv("JINA_API_KEY", "")
    hits = [Hit("1", "d", 1, "x", "t"), Hit("2", "d", 1, "y", "t")]
    assert rerank("q", hits) == hits


def test_rerank_honours_provider_order(monkeypatch):
    import httpx

    from app.config import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("JINA_API_KEY", "test-key")
    seen = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        seen.update(url=url, headers=headers, body=json)
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "results": [
                    {"index": 1, "relevance_score": 0.9},
                    {"index": 0, "relevance_score": 0.1},
                ]
            },
        )

    monkeypatch.setattr(httpx, "post", fake_post)
    hits = [Hit("1", "d", 1, "first", "t"), Hit("2", "d", 1, "second", "t")]
    out = rerank("q", hits)
    assert [h.chunk_id for h in out] == ["2", "1"]
    assert out[0].score == 0.9
    assert seen["body"]["top_n"] == 2 and seen["headers"]["authorization"] == "Bearer test-key"
