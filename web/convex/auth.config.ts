// The tokens Better Auth mints carry a Convex-specific claim, and the deployment
// verifies them against the JWKS the component publishes. This provider tells
// Convex to trust that issuer. Every function that reads the caller's identity
// (via `authComponent.getAuthUser`) depends on it.

import type { AuthConfig } from "convex/server";
import { getAuthConfigProvider } from "@convex-dev/better-auth/auth-config";

export default {
  providers: [getAuthConfigProvider()],
} satisfies AuthConfig;
