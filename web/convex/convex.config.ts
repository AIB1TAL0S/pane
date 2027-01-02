// The app definition: the environment variables the functions may read, plus the
// Better Auth component (users, sessions, OAuth accounts, JWKS for token
// verification).

import { defineApp } from "convex/server";
import { v } from "convex/values";
import betterAuth from "@convex-dev/better-auth/convex.config";

const app = defineApp({
  env: {
    // Better Auth: session signing. Generate with `openssl rand -base64 32`.
    BETTER_AUTH_SECRET: v.string(),
    // The web app's public origin: the OAuth flow returns here, and it is the
    // only origin allowed to call the auth routes.
    SITE_URL: v.string(),
    AUTH_GOOGLE_CLIENT_ID: v.string(),
    AUTH_GOOGLE_CLIENT_SECRET: v.string(),
    KEY_ENCRYPTION_SECRET: v.string(),
    JINA_API_KEY: v.optional(v.string()),
  },
});

app.use(betterAuth);

export default app;
