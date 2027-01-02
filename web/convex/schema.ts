// Pane's data model. Every function that reads a document's rows goes through
// `requireAccess` in access.ts first — Convex has no row-level security, so
// access is enforced in code, in one place.

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // The app's per-user profile. The Better Auth user (name, email, image, OAuth
  // account, sessions) lives in the component's own tables; `userId` is that
  // user's id. Created lazily on first authenticated call (see access.ts).
  users: defineTable({
    userId: v.string(),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    picture: v.optional(v.string()),
    // The user's own AI key, AES-GCM encrypted with KEY_ENCRYPTION_SECRET.
    // Decrypted only inside actions; never returned to the browser.
    // Chat provider.
    aiProvider: v.optional(v.string()), // "openai" | "openrouter" | "kilo" | "custom"
    aiBaseUrl: v.optional(v.string()),
    aiChatModel: v.optional(v.string()),
    encryptedApiKey: v.optional(v.string()),
    // Embedding provider. Separate from chat: embeddings may come from another
    // company (e.g. a gateway with no embedding model + Jina). Vectors are
    // always 1536-d to match the index.
    embedProvider: v.optional(v.string()), // "openai" | "jina" | "custom"
    embedBaseUrl: v.optional(v.string()),
    embedModel: v.optional(v.string()),
    encryptedEmbedApiKey: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_email", ["email"]),

  documents: defineTable({
    ownerId: v.id("users"),
    title: v.string(),
    filename: v.string(),
    storageId: v.id("_storage"),
    status: v.string(), // "uploading" | "ready" | "error"
    error: v.optional(v.string()),
    pageCount: v.optional(v.number()),
    chunkCount: v.optional(v.number()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_status", ["status"]),

  documentAccess: defineTable({
    documentId: v.id("documents"),
    userId: v.id("users"),
    role: v.string(), // "viewer"
  })
    .index("by_document", ["documentId"])
    .index("by_user", ["userId", "documentId"]),

  chunks: defineTable({
    documentId: v.id("documents"),
    page: v.number(),
    text: v.string(),
    embedding: v.optional(v.array(v.float64())),
    // Search index on text, filterable by documentId.
    text_search: v.string(), // searchable copy of text (Convex search indexes a dedicated field)
  })
    .index("by_document", ["documentId"])
    // Both search arms are scoped to one document at a time, so each index must
    // support filtering by documentId (plural `filterFields` — the singular key
    // is silently ignored and the index would deploy unscoped, matching every user's chunks).
    .searchIndex("search_text", {
      searchField: "text_search",
      filterFields: ["documentId"],
    })
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1536,
      filterFields: ["documentId"],
    }),

  conversations: defineTable({
    ownerId: v.id("users"),
    title: v.string(),
    // Convex appends _creationTime to every index, so this also orders by time.
  }).index("by_owner", ["ownerId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    role: v.union(v.literal("user"), v.literal("assistant")),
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
    // _creationTime is implicit at the end of the index: this orders messages by time.
  }).index("by_conversation", ["conversationId"]),
});
