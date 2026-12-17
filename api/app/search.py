"""Hybrid retrieval: vector + keyword, fused by RRF, optionally reranked.

Every SQL query here runs on a caller-scoped connection (see db.user_conn), so
Postgres RLS removes any chunk the caller cannot read BEFORE ranking.
"""

from __future__ import annotations

from dataclasses import dataclass

import httpx

from .config import get_settings

RRF_K = 60
CANDIDATES = 50  # per arm
RERANK_IN = 20
KEEP = 5


@dataclass
class Hit:
    chunk_id: str
    document_id: str
    page: int
    content: str
    document_title: str
    score: float = 0.0


def rrf(rankings: list[list[str]], k: int = RRF_K) -> dict[str, float]:
    """Reciprocal Rank Fusion over any number of ranked id lists."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, cid in enumerate(ranking, start=1):
            scores[cid] = scores.get(cid, 0.0) + 1.0 / (k + rank)
    return scores


def _vector_arm(cur, emb: list[float], limit: int) -> list[str]:
    cur.execute(
        """select c.id::text from public.chunks c
           join public.documents d on d.id = c.document_id
           where d.status = 'ready'
           order by c.embedding <=> %s::vector limit %s""",
        ("[" + ",".join(map(repr, emb)) + "]", limit),
    )
    return [r[0] for r in cur.fetchall()]


def _keyword_arm(cur, query: str, limit: int) -> list[str]:
    # websearch_to_tsquery tolerates raw user input ("quoted" terms, -exclusions, or).
    cur.execute(
        """select c.id::text from public.chunks c
           join public.documents d on d.id = c.document_id
           where d.status = 'ready' and c.tsv @@ websearch_to_tsquery('english', %s)
           order by ts_rank_cd(c.tsv, websearch_to_tsquery('english', %s)) desc limit %s""",
        (query, query, limit),
    )
    return [r[0] for r in cur.fetchall()]


def _fetch(cur, ids: list[str]) -> dict[str, Hit]:
    if not ids:
        return {}
    cur.execute(
        """select c.id::text, c.document_id::text, c.page, c.content, d.title
           from public.chunks c join public.documents d on d.id = c.document_id
           where c.id = any(%s::uuid[])""",
        (ids,),
    )
    return {
        r[0]: Hit(chunk_id=r[0], document_id=r[1], page=r[2], content=r[3], document_title=r[4]) for r in cur.fetchall()
    }


def hybrid_search(cur, query: str, emb: list[float], *, vector_only: bool = False, rerank_: bool = True) -> list[Hit]:
    """Fused hits, best first. RLS has already pruned unreachable chunks."""
    vec = _vector_arm(cur, emb, CANDIDATES)
    kw = [] if vector_only else _keyword_arm(cur, query, CANDIDATES)
    scores = rrf([vec, kw]) if kw else rrf([vec])
    ranked = sorted(scores, key=lambda c: (-scores[c], c))
    hits = _fetch(cur, ranked[: RERANK_IN if get_settings().jina_api_key else KEEP])
    ordered = [hits[c] for c in ranked if c in hits]
    for h in ordered:
        h.score = scores[h.chunk_id]
    if rerank_ and not vector_only:
        ordered = rerank(query, ordered)
    return ordered[:KEEP]


def rerank(query: str, hits: list[Hit]) -> list[Hit]:
    """Jina reranker. No key → unchanged order."""
    key = get_settings().jina_api_key
    if not key or len(hits) <= 1:
        return hits
    r = httpx.post(
        "https://api.jina.ai/v1/rerank",
        headers={"authorization": f"Bearer {key}"},
        json={
            "model": get_settings().jina_rerank_model,
            "query": query,
            "documents": [h.content for h in hits],
            "top_n": len(hits),
        },
        timeout=20,
    )
    r.raise_for_status()
    order = sorted(r.json()["results"], key=lambda res: -res["relevance_score"])
    out = [hits[res["index"]] for res in order]
    for h, res in zip(out, order, strict=True):
        h.score = res["relevance_score"]
    return out
