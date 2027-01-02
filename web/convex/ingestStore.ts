// Database steps of ingest: the pure-Convex half that a "use node" action
// cannot hold (mutations and queries cannot run under "use node").

import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

/** The document if it is still awaiting ingest; null otherwise. */
export const pending = internalQuery({
  args: { documentId: v.id("documents") },
  returns: v.union(
    v.object({ ownerId: v.id("users"), filename: v.string(), storageId: v.id("_storage") }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (doc === null || doc.status !== "uploading") return null;
    return { ownerId: doc.ownerId, filename: doc.filename, storageId: doc.storageId };
  },
});

/** The owner's embedding settings; the key is still encrypted. */
export const ownerSettings = internalQuery({
  args: { ownerId: v.id("users") },
  returns: v.union(
    v.object({
      encryptedEmbedApiKey: v.optional(v.string()),
      embedBaseUrl: v.optional(v.string()),
      embedModel: v.optional(v.string()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const u = await ctx.db.get(args.ownerId);
    return u === null
      ? null
      : { encryptedEmbedApiKey: u.encryptedEmbedApiKey, embedBaseUrl: u.embedBaseUrl, embedModel: u.embedModel };
  },
});

export const storeChunks = internalMutation({
  args: {
    documentId: v.id("documents"),
    pageCount: v.number(),
    chunks: v.array(v.object({ page: v.number(), text: v.string(), embedding: v.array(v.float64()) })),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const doc = await ctx.db.get(args.documentId);
    if (doc === null) return null;
    for (const c of args.chunks) {
      await ctx.db.insert("chunks", { documentId: args.documentId, page: c.page, text: c.text, text_search: c.text, embedding: c.embedding });
    }
    await ctx.db.patch(args.documentId, { status: "ready", pageCount: args.pageCount, chunkCount: args.chunks.length });
    return null;
  },
});

export const markFailed = internalMutation({
  args: { documentId: v.id("documents"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const doc = await ctx.db.get(args.documentId);
    if (doc === null) return null;
    await ctx.db.patch(args.documentId, { status: "error", error: args.error.slice(0, 300) });
    return null;
  },
});
