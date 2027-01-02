// OpenAI-compatible chat/embedding calls and the Jina reranker.
//
// Everything here is pure: credentials come in as arguments and `fetch` is
// injectable, so tests never touch the network. Only `use node` actions import
// this module; nothing here reads the database.

export type Fetch = typeof globalThis.fetch;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type StreamDelta = { delta: string; finishReason: string | null };

export const SYSTEM = `You answer questions using ONLY the numbered passages below, which come from documents the user can access.
Cite the passage(s) you rely on inline as [1], [2], etc.
If the passages do not contain the answer, say so plainly and do not guess.`;

/** Defaults from api/app/config.py, applied when a user has not set them. */
export const OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
/** Vector size of the `chunks.embedding` index. Every embed call requests this explicitly, because a provider's default may differ (Jina v4: 2048). */
export const EMBEDDING_DIMENSIONS = 1536;
export const RERANK_MODEL = "jina-reranker-v2-base-multilingual";

/** OpenAI's per-request cap on embedding inputs. */
export const EMBED_BATCH = 96;

async function readError(res: Response): Promise<Error> {
  let detail = "";
  try {
    const body: { error?: { message?: string } } | null = await res.json();
    detail = body?.error?.message ?? "";
  } catch {
    // Non-JSON error body: the status line alone is enough.
  }
  const status = `${res.status}${res.statusText ? " " + res.statusText : ""}`;
  return new Error(`AI request failed (${status})${detail ? ": " + detail : ""}`);
}

export type EmbedOptions = {
  baseUrl: string;
  apiKey: string;
  model: string;
  texts: string[];
  /** Vector size to request (Matryoshka models). Sent whenever set: the index is 1536 and a provider's default may differ. */
  dimensions?: number;
  /** Inputs per request; defaults to OpenAI's cap. */
  batchSize?: number;
  fetch?: Fetch;
};

/**
 * Embeddings from any OpenAI-compatible provider, in batches.
 * Order is preserved; the result is always `texts.length` long.
 */
export async function embedTexts(opts: EmbedOptions): Promise<number[][]> {
  const f = opts.fetch ?? globalThis.fetch;
  const size = opts.batchSize ?? EMBED_BATCH;
  const out: number[][] = [];
  for (let i = 0; i < opts.texts.length; i += size) {
    const body: { model: string; input: string[]; dimensions?: number } = {
      model: opts.model,
      input: opts.texts.slice(i, i + size),
    };
    if (opts.dimensions !== undefined) body.dimensions = opts.dimensions;
    const res = await f(opts.baseUrl.replace(/\/+$/, "") + "/embeddings", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await readError(res);
    // OpenAI may return `data` out of order; `index` restores input order.
    const json: { data: { index?: number; embedding: number[] }[] } = await res.json();
    out.push(...[...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding));
  }
  return out;
}

export type ChatStreamOptions = {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  fetch?: Fetch;
};

type CompletionChunk = {
  choices: { delta: { content?: string | null }; finish_reason: string | null }[];
};

/**
 * Streamed chat completion: POSTs with `stream: true` and yields one
 * `{delta, finishReason}` per SSE `data:` line that carries either.
 */
export async function* chatStream(opts: ChatStreamOptions): AsyncGenerator<StreamDelta, void, undefined> {
  const res = await (opts.fetch ?? globalThis.fetch)(opts.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
    body: JSON.stringify({ model: opts.model, messages: opts.messages, stream: true, temperature: 0.2 }),
    signal: opts.signal,
  });
  if (!res.ok) throw await readError(res);
  if (res.body === null) throw new Error("AI request returned no body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl = buf.indexOf("\n");
      while (nl !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        nl = buf.indexOf("\n");
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        const chunk: CompletionChunk = JSON.parse(data);
        for (const choice of chunk.choices) {
          if (choice.delta.content || choice.finish_reason) {
            yield { delta: choice.delta.content ?? "", finishReason: choice.finish_reason };
          }
        }
      }
    }
  } finally {
    // No-op once the stream ended; on an errored stream it rejects, which must not mask the original error.
    reader.cancel().catch(() => undefined);
  }
}

export type RerankHit = { index: number; score: number };

/** Jina reranker. No key or ≤1 text → identity order with score 0. */
export async function rerank(opts: {
  apiKey: string | undefined;
  model: string;
  query: string;
  texts: string[];
  fetch?: Fetch;
}): Promise<RerankHit[]> {
  if (!opts.apiKey || opts.texts.length <= 1) {
    return opts.texts.map((_, index) => ({ index, score: 0 }));
  }
  const res = await (opts.fetch ?? globalThis.fetch)("https://api.jina.ai/v1/rerank", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
    body: JSON.stringify({ model: opts.model, query: opts.query, documents: opts.texts, top_n: opts.texts.length }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw await readError(res);
  const json: { results: { index: number; relevance_score: number }[] } = await res.json();
  return [...json.results]
    .sort((a, b) => b.relevance_score - a.relevance_score)
    .map((r) => ({ index: r.index, score: r.relevance_score }));
}

const CITE = /\[(?:[1-9]\d?)\]/g; // 1-based; [0] is not a citation

/** Distinct citation numbers in order of first appearance. */
export function parseCitations(text: string): number[] {
  const seen: number[] = [];
  for (const m of text.matchAll(CITE)) {
    const n = Number(m[0].slice(1, -1));
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/** Chat messages: system prompt with numbered passages, then history, then the question. */
export function buildMessages(
  history: { role: "user" | "assistant"; content: string }[],
  question: string,
  hits: { documentTitle: string; page: number; text: string }[],
): ChatMessage[] {
  const passages =
    hits.length === 0
      ? "(none)"
      : hits.map((h, i) => `[${i + 1}] (${h.documentTitle}, page ${h.page})\n${h.text}`).join("\n\n");
  return [
    { role: "system", content: `${SYSTEM}\n\nPassages:\n${passages}` },
    ...history,
    { role: "user", content: question },
  ];
}
