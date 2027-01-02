// Conversations and their messages. Messages are written by chat.ts; this file
// is the CRUD the sidebar needs. Every function is owner-only.

import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireUser, type AccessCtx } from "./access";

const messageFields = {
  _id: v.id("messages"),
  _creationTime: v.number(),
  role: v.string(),
  documents: v.optional(v.array(v.id("documents"))),
  citations: v.optional(
    v.array(
      v.object({
        n: v.number(),
        chunkId: v.id("chunks"),
        documentId: v.id("documents"),
        documentTitle: v.string(),
        page: v.number(),
        snippet: v.string(),
      }),
    ),
  ),
  content: v.string(),
};

async function ownedConversation(
  ctx: AccessCtx,
  userId: Id<"users">,
  conversationId: Id<"conversations">,
): Promise<Doc<"conversations">> {
  const conversation = await ctx.db.get(conversationId);
  if (conversation === null || conversation.ownerId !== userId) throw new ConvexError("Not found");
  return conversation;
}

export const createConversation = mutation({
  args: {},
  returns: v.id("conversations"),
  handler: async (ctx): Promise<Id<"conversations">> => {
    const userId = await requireUser(ctx);
    return ctx.db.insert("conversations", { ownerId: userId, title: "New conversation" });
  },
});

/** Newest first. */
export const listConversations = query({
  args: {},
  returns: v.array(
    v.object({ _id: v.id("conversations"), _creationTime: v.number(), ownerId: v.id("users"), title: v.string() }),
  ),
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    return ctx.db
      .query("conversations")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .order("desc")
      .collect();
  },
});

/** Oldest first. */
export const listMessages = query({
  args: { conversationId: v.id("conversations") },
  returns: v.array(v.object(messageFields)),
  handler: async (ctx, { conversationId }) => {
    const userId = await requireUser(ctx);
    await ownedConversation(ctx, userId, conversationId);
    // The stored row also carries `conversationId`, which is not part of the public shape.
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .collect();
    return rows.map(({ conversationId: _c, ...message }) => message);
  },
});

export const deleteConversation = mutation({
  args: { conversationId: v.id("conversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    const userId = await requireUser(ctx);
    await ownedConversation(ctx, userId, conversationId);
    for (const message of await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .collect()) {
      await ctx.db.delete(message._id);
    }
    await ctx.db.delete(conversationId);
    return null;
  },
});
