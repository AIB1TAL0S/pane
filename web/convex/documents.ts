// Document endpoints. Every function checks access via access.ts first —
// Convex has no row-level security, so that is the one gate.

import { v, ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireAccess, requireOwner, requireUser } from "./access";
import type { Role } from "./access";

const docFields = {
  _id: v.id("documents"),
  _creationTime: v.number(),
  ownerId: v.id("users"),
  title: v.string(),
  filename: v.string(),
  storageId: v.id("_storage"),
  status: v.string(),
  error: v.optional(v.string()),
  pageCount: v.optional(v.number()),
  chunkCount: v.optional(v.number()),
};
const roleField = { role: v.union(v.literal("owner"), v.literal("viewer")) };

type DocWithRole = Doc<"documents"> & { role: Role };

/** Newest first. Owned documents and documents shared with the caller. */
export const listDocuments = query({
  args: {},
  returns: v.array(v.object({ ...docFields, ...roleField })),
  handler: async (ctx): Promise<DocWithRole[]> => {
    const userId = await requireUser(ctx);
    const owned = await ctx.db
      .query("documents")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect();
    const grants = await ctx.db
      .query("documentAccess")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const shared: DocWithRole[] = [];
    for (const grant of grants) {
      const doc = await ctx.db.get(grant.documentId);
      if (doc !== null) shared.push({ ...doc, role: "viewer" });
    }
    const mine: DocWithRole[] = owned.map((doc) => ({ ...doc, role: "owner" }));
    return [...mine, ...shared].sort((a, b) => b._creationTime - a._creationTime);
  },
});

export const getDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.object({ ...docFields, ...roleField }),
  handler: async (ctx, { documentId }): Promise<DocWithRole> => {
    const { role } = await requireAccess(ctx, documentId);
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Not found");
    return { ...doc, role };
  },
});

/** A one-time URL the browser PUTs the file bytes to; its id becomes `createDocument`'s `storageId`. */
export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireUser(ctx);
    return ctx.storage.generateUploadUrl();
  },
});

/** Inserts the row as `uploading`; `internal.ingest.ingestDocument` parses and embeds it. */
export const createDocument = mutation({
  args: { storageId: v.id("_storage"), title: v.string(), filename: v.string() },
  returns: v.id("documents"),
  handler: async (ctx, { storageId, title, filename }): Promise<Id<"documents">> => {
    const userId = await requireUser(ctx);
    const documentId = await ctx.db.insert("documents", {
      ownerId: userId,
      title,
      filename,
      storageId,
      status: "uploading",
    });
    await ctx.scheduler.runAfter(0, internal.ingest.ingestDocument, { documentId });
    return documentId;
  },
});

/** Removes chunks, grants, the stored file and the row. */
export const deleteDocument = mutation({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }) => {
    await requireOwner(ctx, documentId);
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Not found");
    for (const chunk of await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect()) {
      await ctx.db.delete(chunk._id);
    }
    for (const grant of await ctx.db
      .query("documentAccess")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect()) {
      await ctx.db.delete(grant._id);
    }
    await ctx.storage.delete(doc.storageId);
    await ctx.db.delete(documentId);
    return null;
  },
});

export const share = mutation({
  args: { documentId: v.id("documents"), email: v.string() },
  returns: v.null(),
  handler: async (ctx, { documentId, email }) => {
    await requireOwner(ctx, documentId);
    const target = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase().trim()))
      .first();
    if (target === null) throw new ConvexError("No user with that email");
    const existing = await ctx.db
      .query("documentAccess")
      .withIndex("by_user", (q) => q.eq("userId", target._id).eq("documentId", documentId))
      .first();
    if (existing === null) {
      await ctx.db.insert("documentAccess", { documentId, userId: target._id, role: "viewer" });
    }
    return null;
  },
});

export const unshare = mutation({
  args: { documentId: v.id("documents"), userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { documentId, userId }) => {
    await requireOwner(ctx, documentId);
    const grant = await ctx.db
      .query("documentAccess")
      .withIndex("by_user", (q) => q.eq("userId", userId).eq("documentId", documentId))
      .first();
    if (grant !== null) await ctx.db.delete(grant._id);
    return null;
  },
});

export const listShares = query({
  args: { documentId: v.id("documents") },
  returns: v.array(
    v.object({
      userId: v.id("users"),
      email: v.optional(v.string()),
      name: v.optional(v.string()),
      role: v.string(),
    }),
  ),
  handler: async (ctx, { documentId }) => {
    await requireAccess(ctx, documentId);
    const grants = await ctx.db
      .query("documentAccess")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    const out: { userId: Id<"users">; email?: string; name?: string; role: string }[] = [];
    for (const grant of grants) {
      const user = await ctx.db.get(grant.userId);
      out.push({ userId: grant.userId, email: user?.email, name: user?.name, role: grant.role });
    }
    return out;
  },
});

/** A temporary URL to open the stored file. Gated by document access, not by storage id. */
export const getStorageUrl = query({
  args: { documentId: v.id("documents") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { documentId }) => {
    await requireAccess(ctx, documentId);
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Not found");
    return ctx.storage.getUrl(doc.storageId);
  },
});

/** Every chunk of one document in reading order: by page, then insertion. */
export const listChunks = query({
  args: { documentId: v.id("documents") },
  returns: v.array(
    v.object({
      _id: v.id("chunks"),
      page: v.number(),
      text: v.string(),
    }),
  ),
  handler: async (ctx, { documentId }) => {
    await requireAccess(ctx, documentId);
    const chunks = await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    // `by_document` orders by `_creationTime` within a document; sort by page on top.
    return chunks
      .sort((a, b) => a.page - b.page || a._creationTime - b._creationTime)
      .map(({ _id, page, text }) => ({ _id, page, text }));
  },
});
