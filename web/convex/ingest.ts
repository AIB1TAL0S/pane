// Parse an upload, chunk it, embed the chunks with the owner's AI key, store.
// Ported from api/app/documents.py + ingest.py. Scheduled by `createDocument`.

"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { embedTexts, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } from "./lib/ai";
import { chunkPages } from "./lib/chunking";
import { decrypt } from "./lib/crypto";
import { parseUpload } from "./lib/pdf";

export const ingestDocument = internalAction({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const doc = await ctx.runQuery(internal.ingestStore.pending, { documentId: args.documentId });
    if (doc === null) return null; // already ingested, failed, or deleted

    try {
      const secret = process.env.KEY_ENCRYPTION_SECRET;
      if (secret === undefined) throw new Error("KEY_ENCRYPTION_SECRET is not set");
      const blob = await ctx.storage.get(doc.storageId);
      if (blob === null) throw new Error("Upload is missing from storage");
      const settings = await ctx.runQuery(internal.ingestStore.ownerSettings, { ownerId: doc.ownerId });
      if (settings === null || settings.encryptedEmbedApiKey === undefined || settings.embedBaseUrl === undefined) {
        throw new Error("No embedding key: add one in settings");
      }
      const apiKey = await decrypt(settings.encryptedEmbedApiKey, secret);
      const pages = await parseUpload(doc.filename, new Uint8Array(await blob.arrayBuffer()));
      const chunks = chunkPages(pages);
      if (chunks.length === 0) throw new Error("The document has no text to index");
      const embeddings = await embedTexts({
        baseUrl: settings.embedBaseUrl,
        apiKey,
        model: settings.embedModel ?? DEFAULT_EMBEDDING_MODEL,
        texts: chunks.map((c) => c.text),
        dimensions: EMBEDDING_DIMENSIONS,
      });
      await ctx.runMutation(internal.ingestStore.storeChunks, {
        documentId: args.documentId,
        pageCount: pages.length,
        chunks: chunks.map((c, i) => ({ page: c.page, text: c.text, embedding: embeddings[i] })),
      });
    } catch (e) {
      await ctx.runMutation(internal.ingestStore.markFailed, {
        documentId: args.documentId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return null;
  },
});
