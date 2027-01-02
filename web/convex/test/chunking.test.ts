import { describe, expect, it } from "vitest";
import { HARD_CAP_CHARS, TARGET_CHARS, chunkPages } from "../lib/chunking";

// Mirrors api/tests/test_ingest.py.

const paras = (n: number, size = 200) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i} ${"x".repeat(size)}`).join("\n\n");

describe("chunkPages", () => {
  it("packs paragraphs up to the target", () => {
    const chunks = chunkPages([{ page: 1, text: paras(30) }]); // 30 × ~212 chars ≈ 6400
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.text.length <= TARGET_CHARS)).toBe(true);
    // Nothing lost.
    expect(chunks.map((c) => c.text).join("\n\n").length).toBe(paras(30).length);
  });

  it("never crosses pages and keeps the page number", () => {
    const chunks = chunkPages([
      { page: 1, text: paras(3) },
      { page: 7, text: paras(3) },
    ]);
    expect(new Set(chunks.map((c) => c.page))).toEqual(new Set([1, 7]));
    expect(chunks.every((c) => c.text.includes("Paragraph"))).toBe(true);
  });

  it("skips empty pages", () => {
    expect(chunkPages([{ page: 1, text: "" }, { page: 2, text: "   \n\n  " }])).toEqual([]);
  });

  it("splits a single long paragraph on sentence boundaries with the hard cap", () => {
    const sentence = "This is a sentence that ends here. ";
    const longPara = sentence.repeat(400); // ~14000 chars, one paragraph
    const chunks = chunkPages([{ page: 1, text: longPara }]);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((c) => c.text.length <= HARD_CAP_CHARS)).toBe(true);
    expect(chunks.every((c) => c.text.trimEnd().endsWith("."))).toBe(true); // sentence boundaries kept
  });

  it("hard-cuts a paragraph with no punctuation, losing nothing", () => {
    const total = HARD_CAP_CHARS * 3 + 10;
    const chunks = chunkPages([{ page: 1, text: "x".repeat(total) }]);
    expect(chunks.every((c) => c.text.length <= HARD_CAP_CHARS)).toBe(true);
    expect(chunks.reduce((sum, c) => sum + c.text.length, 0)).toBe(total);
  });

  it("keeps a short page as a single chunk", () => {
    expect(chunkPages([{ page: 3, text: "Hello\n\nworld" }])).toEqual([{ page: 3, text: "Hello\n\nworld" }]);
  });
});
