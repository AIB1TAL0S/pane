// Server-only Better Auth bindings for Next.js: the /api/auth route handler, the
// token reader the proxy uses, and typed fetchers for Convex functions from
// server code. Imported by the proxy and the auth route handler — never from a
// Client Component.
import { convexBetterAuthNextJs } from "@convex-dev/better-auth/nextjs";

export const { handler, isAuthenticated, getToken, fetchAuthQuery, fetchAuthMutation, fetchAuthAction } =
  convexBetterAuthNextJs({
    convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL!,
    convexSiteUrl: process.env.NEXT_PUBLIC_CONVEX_SITE_URL!,
  });
