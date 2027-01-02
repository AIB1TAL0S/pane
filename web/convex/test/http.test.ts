// The wire format of the HTTP layer: SSE frames, JSON errors, bearer tokens.
// The http action itself needs generated code and a deployment, so these test
// the pure helpers it composes, in the exact shapes the frontend parser reads.

import { describe, expect, it } from "vitest";
import { json, readBearer, sse } from "../lib/http";

describe("sse", () => {
  it("frames a token as event: token with a JSON string body", () => {
    expect(sse("token", "he")).toBe('event: token\ndata: "he"\n\n');
  });

  it("frames an object as JSON", () => {
    const frame = sse("done", { conversationId: "k17abc" });
    expect(frame).toBe('event: done\ndata: {"conversationId":"k17abc"}\n\n');
    const [, data] = frame.split("\n");
    expect(JSON.parse(data!.slice("data: ".length))).toEqual({ conversationId: "k17abc" });
  });

  it("keeps the kind and data on their own lines so a parser can split by newline", () => {
    const lines = sse("citations", []).split("\n");
    expect(lines[0]).toBe("event: citations");
    expect(lines[1]).toBe("data: []");
    expect(lines[2]).toBe("");
    expect(lines[3]).toBe("");
  });
});

describe("json", () => {
  it("sets the JSON content type and status", () => {
    const res = json({ error: "Not authenticated" }, 401);
    expect(res.status).toBe(401);
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });

  it("serializes the body", async () => {
    expect(await json({ a: 1 }).text()).toBe('{"a":1}');
  });

  it("defaults to 200", () => {
    expect(json(null).status).toBe(200);
  });
});

describe("readBearer", () => {
  it("reads the token from an Authorization: Bearer header", () => {
    expect(readBearer(new Request("https://x.test/", { headers: { authorization: "Bearer abc.def" } }))).toBe("abc.def");
  });

  it("is case-insensitive on the scheme", () => {
    expect(readBearer(new Request("https://x.test/", { headers: { authorization: "bearer abc" } }))).toBe("abc");
  });

  it("returns null without the header", () => {
    expect(readBearer(new Request("https://x.test/"))).toBeNull();
  });

  it("returns null for a non-bearer scheme", () => {
    expect(readBearer(new Request("https://x.test/", { headers: { authorization: "Basic dXNlcjpwYXNz" } }))).toBeNull();
  });
});
