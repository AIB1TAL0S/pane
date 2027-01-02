import { describe, expect, it } from "vitest";
import { buildMessages, chatStream, embedTexts, parseCitations, rerank, SYSTEM } from "../lib/ai";

/** A `fetch` stand-in that records each request and answers from `respond`. */
function fakeFetch(respond: (url: string, body: Record<string, unknown>, init: RequestInit) => Response) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ url, body, headers });
    return respond(url, body, init ?? {});
  };
  return { f, calls };
}

const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });

describe("embedTexts", () => {
  it("batches by batchSize, preserves order, and omits dimensions when not requested", async () => {
    const { f, calls } = fakeFetch((_, body) => {
      const input = body.input as string[];
      // Return out of order to prove order is restored from `index`.
      // `index` is the position in the batch (as OpenAI returns it), so the
      // embedding itself carries the global position via the input text.
      const pos = ["a", "b", "c"];
      const data = input.map((t) => ({ index: input.indexOf(t), embedding: [pos.indexOf(t)] })).reverse();
      return json({ data });
    });
    const out = await embedTexts({
      baseUrl: "https://x.test/v1/",
      apiKey: "k",
      model: "m",
      texts: ["a", "b", "c"],
      batchSize: 2,
      fetch: f,
    });
    // Batch 1 ["a","b"] arrives reversed, batch 2 ["c"] alone; both restored.
    expect(out).toEqual([[0], [1], [2]]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://x.test/v1/embeddings");
    expect(calls[0].body.input).toEqual(["a", "b"]);
    expect(calls[1].body.input).toEqual(["c"]);
    expect(calls[0].body.dimensions).toBeUndefined();
    expect(calls[0].headers.authorization).toBe("Bearer k");
  });

  it("always sends dimensions when set, including 1536 (a provider's default may differ)", async () => {
    const { f, calls } = fakeFetch(() => json({ data: [{ index: 0, embedding: [] }] }));
    await embedTexts({ baseUrl: "https://x.test/v1", apiKey: "k", model: "m", texts: ["a"], dimensions: 1536, fetch: f });
    await embedTexts({ baseUrl: "https://x.test/v1", apiKey: "k", model: "m", texts: ["a"], dimensions: 768, fetch: f });
    expect(calls[0].body.dimensions).toBe(1536);
    expect(calls[1].body.dimensions).toBe(768);
  });

  it("throws with the provider's message on a non-2xx response", async () => {
    const { f } = fakeFetch(
      () => new Response(JSON.stringify({ error: { message: "Incorrect API key" } }), { status: 401 }),
    );
    await expect(
      embedTexts({ baseUrl: "https://x.test/v1", apiKey: "bad", model: "m", texts: ["a"], fetch: f }),
    ).rejects.toThrow("AI request failed (401): Incorrect API key");
  });
});

describe("parseCitations", () => {
  it("returns distinct numbers in order of first appearance", () => {
    expect(parseCitations("see [1] and [3] and [1]")).toEqual([1, 3]);
    expect(parseCitations("see [2] then [1] and again [2] [3]")).toEqual([2, 1, 3]);
  });

  it("ignores [0], non-numeric, and out-of-range markers", () => {
    expect(parseCitations("array[0] and [99] but not [abc] or [100] or []")).toEqual([99]);
    expect(parseCitations("plain text")).toEqual([]);
  });
});

describe("chatStream", () => {
  function sseResponse(frames: string[]): Response {
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const fr of frames) controller.enqueue(enc.encode(fr));
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  }
  const chunk = (content: string | null, finish: string | null = null) =>
    JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] });

  it("parses SSE data lines, splitting on chunk boundaries, and stops at [DONE]", async () => {
    // Split mid-line and use \r\n to prove the parser is boundary-agnostic.
    const { f } = fakeFetch(() =>
      sseResponse([
        ": keep-alive\n\r\n",
        `data: ${chunk("Hel")}\n\ndata: ${chunk("lo")}\n\n`,
        `data: ${chunk(null, "stop")}\n\ndata: [DONE]\n\ndata: ${chunk("never")}\n\n`,
      ]),
    );
    const got: { delta: string; finishReason: string | null }[] = [];
    for await (const d of chatStream({ baseUrl: "https://x.test/v1", apiKey: "k", model: "m", messages: [], fetch: f })) {
      got.push(d);
    }
    expect(got).toEqual([
      { delta: "Hel", finishReason: null },
      { delta: "lo", finishReason: null },
      { delta: "", finishReason: "stop" },
    ]);
  });

  it("posts stream:true with the messages and bearer token", async () => {
    const { f, calls } = fakeFetch(() => sseResponse(["data: [DONE]\n\n"]));
    const messages = [{ role: "system" as const, content: "s" }];
    for await (const _ of chatStream({ baseUrl: "https://x.test/v1", apiKey: "k", model: "m", messages, fetch: f })) {
      // drain
    }
    expect(calls[0].url).toBe("https://x.test/v1/chat/completions");
    expect(calls[0].body).toMatchObject({ model: "m", messages, stream: true });
    expect(calls[0].headers.authorization).toBe("Bearer k");
  });
});

describe("buildMessages", () => {
  it("builds system + history + question with numbered passages", () => {
    const msgs = buildMessages(
      [
        { role: "user", content: "q1" },
        { role: "assistant", content: "a1" },
      ],
      "q2",
      [
        { documentTitle: "Doc A", page: 3, text: "alpha" },
        { documentTitle: "Doc B", page: 1, text: "beta" },
      ],
    );
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(msgs[0].content).toBe(
      `${SYSTEM}\n\nPassages:\n[1] (Doc A, page 3)\nalpha\n\n[2] (Doc B, page 1)\nbeta`,
    );
    expect(msgs[3].content).toBe("q2");
  });

  it("uses '(none)' when there are no hits", () => {
    expect(buildMessages([], "q", [])[0].content).toBe(`${SYSTEM}\n\nPassages:\n(none)`);
  });
});

describe("rerank", () => {
  it("is identity order with score 0 without a key or with ≤1 text", async () => {
    const { f, calls } = fakeFetch(() => json({ results: [] }));
    expect(await rerank({ apiKey: undefined, model: "r", query: "q", texts: ["a", "b"], fetch: f })).toEqual([
      { index: 0, score: 0 },
      { index: 1, score: 0 },
    ]);
    expect(await rerank({ apiKey: "k", model: "r", query: "q", texts: ["only"], fetch: f })).toEqual([
      { index: 0, score: 0 },
    ]);
    expect(calls).toHaveLength(0);
  });

  it("honours the provider's order and scores", async () => {
    const { f, calls } = fakeFetch(() =>
      json({ results: [
        { index: 2, relevance_score: 0.9 },
        { index: 0, relevance_score: 0.5 },
        { index: 1, relevance_score: 0.7 },
      ] }),
    );
    const out = await rerank({ apiKey: "k", model: "r", query: "q", texts: ["a", "b", "c"], fetch: f });
    expect(out).toEqual([
      { index: 2, score: 0.9 },
      { index: 1, score: 0.7 },
      { index: 0, score: 0.5 },
    ]);
    expect(calls[0].url).toBe("https://api.jina.ai/v1/rerank");
    expect(calls[0].headers.authorization).toBe("Bearer k");
    expect(calls[0].body).toEqual({ model: "r", query: "q", documents: ["a", "b", "c"], top_n: 3 });
  });
});
