import { describe, expect, it } from "vitest";
import { RRF_K, fuse, rrf } from "../lib/rrf";

// Mirrors api/tests/test_search.py.

describe("rrf", () => {
  it("prefers items in both lists", () => {
    const s = rrf([["a", "b", "c"], ["c", "d", "a"]]);
    // items in both lists beat single-list items; c and a are symmetric (3+1 vs 1+3) → exact tie
    expect(s.get("c")).toBe(s.get("a"));
    expect(s.get("a")!).toBeGreaterThan(s.get("b")!);
    expect(s.get("b")).toBe(s.get("d"));
  });

  it("matches the k=60 reference", () => {
    const s = rrf([["a"], ["a"]], 60);
    expect(Math.abs(s.get("a")! - 2 / 61)).toBeLessThan(1e-12);
  });

  it("defaults k to 60", () => {
    expect(RRF_K).toBe(60);
    expect(rrf([["a"]]).get("a")).toBe(1 / 61);
  });

  it("returns empty for empty lists", () => {
    expect(rrf([[], []]).size).toBe(0);
    expect(rrf([]).size).toBe(0);
  });

  it("sums a repeated id within one list", () => {
    const s = rrf([["a", "a"]], 0);
    expect(s.get("a")).toBe(1 + 1 / 2);
  });
});

describe("fuse", () => {
  it("orders best first and breaks ties by id", () => {
    const out = fuse(["c", "a"], ["a", "c"]);
    // Symmetric ranks → exact tie → alphabetical id order.
    expect(out.map((h) => h.id)).toEqual(["a", "c"]);
  });

  it("uses the vector list alone when the keyword arm is empty", () => {
    const out = fuse(["x", "y"], []);
    expect(out.map((h) => h.id)).toEqual(["x", "y"]);
    expect(out[0].score).toBe(1 / 61);
  });

  it("returns nothing for two empty arms", () => {
    expect(fuse([], [])).toEqual([]);
  });
});
