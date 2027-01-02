// The node half of saving AI settings: WebCrypto (AES-GCM + PBKDF2) exists only
// in the node runtime, and a node module cannot define db mutations, so the
// write is `users.applyAiKey`. Both keys (chat, embedding) are encrypted with
// the same deployment secret.

"use node";

import { ConvexError, v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { encrypt } from "./lib/crypto";

function httpsUrl(raw: string, label: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new ConvexError(`${label} must start with http:// or https://`);
  return url;
}

function validKey(raw: string, label: string): string {
  const key = raw.trim();
  if (key.length < 8) throw new ConvexError(`That ${label} looks too short`);
  return key;
}

/** Internal: called by `settings.setAiKey` with the caller already resolved. */
export const encryptAndStoreAiKey = internalAction({
  args: {
    userId: v.id("users"),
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
    const secret = process.env.KEY_ENCRYPTION_SECRET;
    if (secret === undefined) throw new Error("KEY_ENCRYPTION_SECRET is not set");
    const encryptedApiKey = await encrypt(validKey(args.apiKey, "API key"), secret);
    const encryptedEmbedApiKey = await encrypt(validKey(args.embedApiKey, "embedding API key"), secret);
    await ctx.runMutation(internal.users.applyAiKey, {
      userId: args.userId,
      provider: args.provider.trim() || "custom",
      baseUrl: httpsUrl(args.baseUrl, "Base URL"),
      chatModel: args.chatModel.trim(),
      encryptedApiKey,
      embedProvider: args.embedProvider.trim() || "custom",
      embedBaseUrl: httpsUrl(args.embedBaseUrl, "Embedding base URL"),
      embedModel: args.embedModel.trim(),
      encryptedEmbedApiKey,
    });
    return null;
  },
});
