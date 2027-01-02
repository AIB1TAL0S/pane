// Better Auth on Convex: the component client, the server instance factory, and
// the one public query the client uses for the session. Users are stored in the
// component's own tables; `users.ts` keeps the app's profile row (AI settings)
// keyed by the Better Auth user id.

import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { isRunMutationCtx } from "@convex-dev/better-auth/utils";
import { convex } from "@convex-dev/better-auth/plugins";
import { betterAuth } from "better-auth/minimal";
import { query } from "./_generated/server";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { env } from "./_generated/server";
import authConfig from "./auth.config";

export const authComponent = createClient<DataModel>(components.betterAuth);

/** The shape the client sees: the Better Auth user plus whether an AI key is saved. */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  hasKey: boolean;
};

export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth({
    baseURL: env.SITE_URL,
    database: authComponent.adapter(ctx),
    socialProviders: {
      google: {
        clientId: env.AUTH_GOOGLE_CLIENT_ID,
        clientSecret: env.AUTH_GOOGLE_CLIENT_SECRET,
      },
    },
    plugins: [convex({ authConfig })],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // The app's profile row (users.createProfile lowercases the email so
            // `by_email` — the share dialog — matches case-insensitively). Sign-up
            // only happens inside an HTTP action, whose ctx can run mutations.
            if (!isRunMutationCtx(ctx)) throw new Error("user.create hook needs a mutation-capable ctx");
            await ctx.runMutation(internal.users.createProfile, {
              userId: user.id,
              name: user.name,
              email: user.email,
              picture: user.image ?? undefined,
            });
          },
        },
      },
    },
  });

/** The signed-in user, or null. Public: the landing and sign-in pages use it. */
export const getCurrentUser = query({
  args: {},
  handler: async (ctx): Promise<SessionUser | null> => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (user === undefined) return null;
    const profile = await ctx.db
      .query("users")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .first();
    return {
      id: user._id,
      name: user.name,
      email: user.email,
      image: user.image ?? null,
      hasKey: profile?.encryptedApiKey !== undefined,
    };
  },
});
