// Streaming chat, split into the steps an httpAction composes so tokens can be
// flushed to the browser as they arrive (Convex serializes action results, so
// the stream loop itself lives in http.ts).
//
// The user's own AI key is decrypted here, inside the backend, for this one
// request. It never leaves the server.

import { v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { buildMessages, type ChatMessage } from "./lib/ai";

/** Prior turns as the prompt builder takes them (no system turn comes from history). */
export type HistoryTurn = { role: "user" | "assistant"; content: string };

const SNIPPET = 240;

export const citation = v.object({
  n: v.number(),
  chunkId: v.id("chunks"),
  documentId: v.id("documents"),
  documentTitle: v.string(),
  page: v.number(),
  snippet: v.string(),
});
export type Citation = { n: number; chunkId: Id<"chunks">; documentId: Id<"documents">; documentTitle: string; page: number; snippet: string };

/** Start a conversation when the request didn't name one. */
export const createConversationFor = internalMutation({
  args: { ownerId: v.id("users") },
  returns: v.id("conversations"),
  handler: async (ctx, args) =>
    ctx.db.insert("conversations", { ownerId: args.ownerId, title: "New conversation" }),
});

/** Prior turns, oldest first, as plain role/content pairs. */
export const history = internalQuery({
  args: { conversationId: v.id("conversations") },
  returns: v.array(v.object({ role: v.union(v.literal("user"), v.literal("assistant")), content: v.string() })),
  handler: async (ctx, args): Promise<HistoryTurn[]> => {
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .collect();
    return rows.map((m) => ({ role: m.role, content: m.content }));
  },
});

/** Title from the first question, like the old API did. */
export const titleFrom = (question: string): string => {
  const t = question.trim().replace(/\s+/g, " ");
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || "New conversation";
};

export const setTitle = internalMutation({
  args: { conversationId: v.id("conversations"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const c = await ctx.db.get(args.conversationId);
    if (c !== null && c.title === "New conversation") {
      await ctx.db.patch(args.conversationId, { title: args.title });
    }
    return null;
  },
});

/** Store the user's question and the assistant's answer with its citations. */
export const storeTurn = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    question: v.string(),
    answer: v.string(),
    cited: v.array(v.number()),
    citations: v.array(citation),
    documentIds: v.array(v.id("documents")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("messages", {
      conversationId: args.conversationId,
      role: "user",
      content: args.question,
      documents: args.documentIds,
    });
    await ctx.db.insert("messages", {
      conversationId: args.conversationId,
      role: "assistant",
      content: args.answer,
      citations: args.citations.filter((c) => args.cited.includes(c.n)),
    });
    return null;
  },
});

export type Hit = {
  _id: Id<"chunks">;
  documentId: Id<"documents">;
  page: number;
  text: string;
  documentTitle: string;
  score: number;
};

/** Numbered citations for the retrieved passages, in the order the prompt lists them. */
export function toCitations(hits: Hit[]): Citation[] {
  return hits.map((h, i) => ({
    n: i + 1,
    chunkId: h._id,
    documentId: h.documentId,
    documentTitle: h.documentTitle,
    page: h.page,
    snippet: h.text.slice(0, SNIPPET),
  }));
}

/** The chat messages to send: system prompt with the passages, prior turns, the question. */
export function toMessages(historyTurns: HistoryTurn[], question: string, hits: Hit[]): ChatMessage[] {
  return buildMessages(historyTurns, question, hits);
}

/** The user's stored AI settings (key still encrypted). Called from the httpAction, whose ctx has no db. */
export const userSettings = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(
    v.object({
      encryptedApiKey: v.optional(v.string()),
      aiBaseUrl: v.optional(v.string()),
      aiChatModel: v.optional(v.string()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const u = await ctx.db.get(args.userId);
    return u === null
      ? null
      : { encryptedApiKey: u.encryptedApiKey, aiBaseUrl: u.aiBaseUrl, aiChatModel: u.aiChatModel };
  },
});
