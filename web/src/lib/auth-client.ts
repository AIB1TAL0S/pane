// Browser-side Better Auth client. Convex-aware: the `convexClient` plugin makes
// `authClient.getSession()` return the Convex access token alongside the session.
import { createAuthClient } from "better-auth/react";
import { convexClient } from "@convex-dev/better-auth/client/plugins";

export const authClient = createAuthClient({
  plugins: [convexClient()],
});
