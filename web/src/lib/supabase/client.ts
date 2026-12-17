"use client";

import { createBrowserClient } from "@supabase/ssr";

/** Browser client. RLS applies: the session is the user's, nothing more. */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
