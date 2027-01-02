// The app's per-user profile: AI settings (the key, encrypted) and the email
// lookup the share dialog uses. The Better Auth user itself (name, email,
// image, OAuth account, sessions) lives in the component's tables; this row is
// created by the user-create hook in auth.ts and keyed by that user's id.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalQuery, internalMutation, query } from "./_generated/server";
import { requireUser } from "./access";

export const AI_PROVIDERS = ["openai", "openrouter", "custom"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** Internal: the profile id for a Better Auth user id, or null. For actions and http actions, which resolve identity in their own ctx and pass the id down. */
export const profileByUserId = internalQuery({
  args: { userId: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("users")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    return profile ? profile._id : null;
  },
});

/** Internal: creates the profile row when Better Auth creates a user (auth.ts hook). */
export const createProfile = internalMutation({
  args: {
    userId: v.string(),
    name: v.string(),
    email: v.string(),
    picture: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("users", {
      userId: args.userId,
      name: args.name,
      email: args.email.toLowerCase(),
      picture: args.picture,
    });
    return null;
  },
});

export const listUsers = query({
  args: { emails: v.array(v.string()) },
  returns: v.array(
    v.object({ _id: v.id("users"), email: v.optional(v.string()), name: v.optional(v.string()) }),
  ),
  handler: async (ctx, args) => {
    await requireUser(ctx);
    const out: { _id: Id<"users">; email?: string; name?: string }[] = [];
    for (const email of args.emails) {
      const user = await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
        .first();
      if (user !== null) out.push({ _id: user._id, email: user.email, name: user.name });
    }
    return out;
  },
});

/** The caller's AI settings. Keys never leave the backend; `hasKey`/`hasEmbedKey` say whether one is saved. */
export const getAiSettings = query({
  args: {},
  returns: v.union(
    v.object({
      provider: v.optional(v.string()),
      baseUrl: v.optional(v.string()),
      chatModel: v.optional(v.string()),
      hasKey: v.boolean(),
      embedProvider: v.optional(v.string()),
      embedBaseUrl: v.optional(v.string()),
      embedModel: v.optional(v.string()),
      hasEmbedKey: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    return {
      provider: user.aiProvider,
      baseUrl: user.aiBaseUrl,
      chatModel: user.aiChatModel,
      hasKey: user.encryptedApiKey !== undefined,
      embedProvider: user.embedProvider,
      embedBaseUrl: user.embedBaseUrl,
      embedModel: user.embedModel,
      hasEmbedKey: user.encryptedEmbedApiKey !== undefined,
    };
  },
});


/** Stores the already-encrypted keys and settings. Internal: called by `settingsNode.encryptAndStoreAiKey`. */
export const applyAiKey = internalMutation({
  args: {
    userId: v.id("users"),
    provider: v.string(),
    baseUrl: v.string(),
    chatModel: v.string(),
    encryptedApiKey: v.string(),
    embedProvider: v.string(),
    embedBaseUrl: v.string(),
    embedModel: v.string(),
    encryptedEmbedApiKey: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, {
      aiProvider: args.provider,
      aiBaseUrl: args.baseUrl,
      aiChatModel: args.chatModel,
      encryptedApiKey: args.encryptedApiKey,
      embedProvider: args.embedProvider,
      embedBaseUrl: args.embedBaseUrl,
      embedModel: args.embedModel,
      encryptedEmbedApiKey: args.encryptedEmbedApiKey,
    });
    return null;
  },
});
