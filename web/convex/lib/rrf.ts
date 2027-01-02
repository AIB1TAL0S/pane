// Reciprocal Rank Fusion: combine ranked id lists into one score per id.
// Ported from api/app/search.py (`rrf`, RRF_K).

export const RRF_K = 60;

/** Reciprocal Rank Fusion over any number of ranked id lists. Ids absent from every list get no entry. */
export function rrf(rankings: string[][], k: number = RRF_K): Map<string, number> {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, i) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + (i + 1)));
    });
  }
  return scores;
}

/**
 * Fuse a vector ranking and a keyword ranking, best first, ties broken by id.
 * Mirrors `hybrid_search`: with no keyword arm only the vector list counts.
 */
export function fuse(vectorIds: string[], textIds: string[]): { id: string; score: number }[] {
  const scores = rrf(textIds.length ? [vectorIds, textIds] : [vectorIds]);
  return [...scores]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
