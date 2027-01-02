// Saving a user's AI settings. Two functions, because the two halves need
// different runtimes: the public action resolves the caller, then runs the node
// action that encrypts with WebCrypto (AES-GCM + PBKDF2, node only). The db
// write stays in users.ts.

import { v, ConvexError } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { authComponent } from "./auth";

export const AI_PROVIDERS = ["openai", "openrouter", "kilo", "custom"] as const;
export const EMBED_PROVIDERS = ["openai", "jina", "custom"] as const;

/** Save the caller's chat + embedding provider settings. Keys are encrypted before they are stored. */
export const setAiKey = action({
  args: {
    provider: v.string(),
    baseUrl: v.string(),
    apiKey: v.string(),
    chatModel: v.string(),
    embedProvider: v.string(),
    embedBaseUrl: v.string(),
    embedApiKey: v.string(),
    embedModel: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    // Identity is read here, in the action's own ctx: `ctx.auth` does not carry
    // into functions an action calls through `runQuery`, so a nested
    // `requireUser` would always see "no user". The profile lookup does not
    // need auth, so it runs as a plain query.
    const authUser = await authComponent.safeGetAuthUser(ctx);
    if (authUser === undefined) throw new ConvexError("Not signed in");
    const userId = await ctx.runQuery(internal.users.profileByUserId, { userId: authUser._id });
    if (userId === null) throw new ConvexError("Profile missing; sign out and in again");
    await ctx.runAction(internal.settingsNode.encryptAndStoreAiKey, { userId, ...args });
    return null;
  },
});
