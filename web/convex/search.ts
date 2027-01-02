// Hybrid retrieval: vector arm per accessible document + keyword arm, fused by
// RRF, optionally reranked with Jina. Ported from api/app/search.py.
//
// Convex vector and text search are both filtered by `documentId` (the index
// filterField), so the vector arm runs once per accessible document. Only the
// caller's own key embeds the query — a viewer never touches the owner's key.

import { v, ConvexError } from "convex/values";
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { embedTexts, rerank, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, RERANK_MODEL } from "./lib/ai";
import { decrypt } from "./lib/crypto";
import { fuse } from "./lib/rrf";

const CANDIDATES = 50; // per arm
const RERANK_IN = 20; // fused candidates handed to the reranker
const KEEP = 5;

export const hit = v.object({
  _id: v.id("chunks"),
  documentId: v.id("documents"),
  documentTitle: v.string(),
  page: v.number(),
  text: v.string(),
  score: v.number(),
});
export type Hit = { _id: Id<"chunks">; documentId: Id<"documents">; documentTitle: string; page: number; text: string; score: number };

/** Document ids `userId` may read (owned or shared, status "ready"). */
export const accessibleIds = internalQuery({
  args: { userId: v.id("users") },
  returns: v.array(v.id("documents")),
  handler: async (ctx, args) => {
    const owned = await ctx.db
      .query("documents")
      .withIndex("by_owner", (q) => q.eq("ownerId", args.userId))
      .collect();
    const grants = await ctx.db
      .query("documentAccess")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const ready = new Set<Id<"documents">>(owned.filter((d) => d.status === "ready").map((d) => d._id));
    // Shared documents need a lookup; only keep those still ready.
    for (const g of grants) {
      if (ready.has(g.documentId)) continue;
      const doc: Doc<"documents"> | null = await ctx.db.get(g.documentId);
      if (doc !== null && doc.status === "ready") ready.add(g.documentId);
    }
    return [...ready];
  },
});

/** Chunk rows with their document title, for a list of chunk ids. */
export const chunksByIds = internalQuery({
  args: { ids: v.array(v.id("chunks")) },
  returns: v.array(v.object({ _id: v.id("chunks"), documentId: v.id("documents"), documentTitle: v.string(), page: v.number(), text: v.string() })),
  handler: async (ctx, args) => {
    const titles = new Map<Id<"documents">, string>();
    const out: { _id: Id<"chunks">; documentId: Id<"documents">; documentTitle: string; page: number; text: string }[] = [];
    for (const id of args.ids) {
      const c = await ctx.db.get(id);
      if (c === null) continue;
      let title = titles.get(c.documentId);
      if (title === undefined) {
        const d = await ctx.db.get(c.documentId);
        title = d?.title ?? "";
        titles.set(c.documentId, title);
      }
      out.push({ _id: c._id, documentId: c.documentId, documentTitle: title, page: c.page, text: c.text });
    }
    return out;
  },
});

/** Keyword arm: text search inside one document. Actions cannot read search indexes. */
export const searchText = internalQuery({
  args: { documentId: v.id("documents"), query: v.string(), limit: v.number() },
  returns: v.array(v.id("chunks")),
  handler: async (ctx, args) =>
    (
      await ctx.db
        .query("chunks")
        // `search()` takes the searchField; the index is chosen by withSearchIndex.
        .withSearchIndex("search_text", (q) => q.search("text_search", args.query).eq("documentId", args.documentId))
        .take(args.limit)
    ).map((c) => c._id),
});

/** Fused hits, best first, for `userId`'s accessible documents. */
export const hybridSearch = internalAction({
  args: { userId: v.id("users"), question: v.string(), limit: v.optional(v.number()) },
  returns: v.array(hit),
  handler: async (ctx, args): Promise<Hit[]> => {
    const keep = args.limit ?? KEEP;
    // Same settings shape as ingest; for search the "owner" is the caller, whose key embeds the query.
    const settings = await ctx.runQuery(internal.ingestStore.ownerSettings, { ownerId: args.userId });
    if (settings === null) throw new ConvexError("Not found");
    if (settings.encryptedEmbedApiKey === undefined || settings.embedBaseUrl === undefined) {
      throw new ConvexError("No embedding key: add one in settings");
    }
    const docIds = await ctx.runQuery(internal.search.accessibleIds, { userId: args.userId });
    if (docIds.length === 0) return [];

    const secret = process.env.KEY_ENCRYPTION_SECRET;
    if (secret === undefined) throw new Error("KEY_ENCRYPTION_SECRET is not set");
    const apiKey = await decrypt(settings.encryptedEmbedApiKey, secret);
    const vector = (
      await embedTexts({
        baseUrl: settings.embedBaseUrl,
        apiKey,
        model: settings.embedModel ?? DEFAULT_EMBEDDING_MODEL,
        texts: [args.question],
        dimensions: EMBEDDING_DIMENSIONS,
      })
    )[0];

    // Both arms run per document because each index filters on documentId.
    const vectorIds: string[] = [];
    const textIds: string[] = [];
    for (const documentId of docIds) {
      const results = await ctx.vectorSearch("chunks", "by_embedding", {
        vector,
        filter: (q) => q.eq("documentId", documentId),
        limit: CANDIDATES,
      });
      vectorIds.push(...results.map((r) => r._id));
      textIds.push(...(await ctx.runQuery(internal.search.searchText, { documentId, query: args.question, limit: CANDIDATES })));
    }
    const fused = fuse(vectorIds, textIds).slice(0, process.env.JINA_API_KEY ? RERANK_IN : keep);

    // Actions have no `db`; one query loads the chunk rows and their document titles.
    const rows = await ctx.runQuery(internal.search.chunksByIds, {
      ids: fused.map((f) => f.id as Id<"chunks">),
    });
    const byId = new Map(rows.map((r) => [r._id, r]));
    const ordered = fused.flatMap((f) => {
      const r = byId.get(f.id as Id<"chunks">);
      return r === undefined ? [] : [{ ...r, score: f.score }];
    });

    const jina = process.env.JINA_API_KEY;
    if (jina && ordered.length > 1) {
      const ranked = await rerank({ apiKey: jina, model: RERANK_MODEL, query: args.question, texts: ordered.map((h) => h.text) });
      return ranked.map((r) => ({ ...ordered[r.index], score: r.score }));
    }
    return ordered.slice(0, keep);
  },
});
