"use client";

import Link from "next/link";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

export default function SignInPage() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onGoogle() {
    setPending(true);
    setError(null);
    // Better Auth opens Google itself and returns here with a session cookie.
    const { error } = await authClient.signIn.social({ provider: "google", callbackURL: "/chat" });
    if (error) {
      setError("Couldn't start Google sign-in. Please try again.");
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      {/* Left: the brand statement and the product as one cited answer. */}
      <section className="hidden flex-col justify-between border-r border-hairline bg-paper px-12 py-10 lg:flex">
        <span className="display text-[22px] leading-none">Pane</span>
        <div>
          <h1 className="display max-w-md text-[3.25rem] leading-[1]">Ask your documents. Answers you can check.</h1>
          <p className="mt-6 max-w-sm text-[14px] leading-[22px] text-ink-muted">
            Answers arrive with numbered citations. Each one names a document and a page, so you can open the
            passage instead of trusting the summary.
          </p>
        </div>
        <p className="mono text-[11px] text-ink-faint">Never shown to you, not even in search.</p>
      </section>

      {/* Right: one thing to do. */}
      <section className="flex flex-col bg-card-surface px-12 py-10">
        <span className="display text-[22px] leading-none lg:invisible">Pane</span>
        <div className="flex flex-1 flex-col justify-center">
          <h2 className="display text-[2.25rem]">Sign in</h2>
          <p className="mt-3 max-w-sm text-[14px] leading-[22px] text-ink-muted">
            Pane uses your Google account. No separate password to remember.
          </p>
          {error && (
            <p role="alert" className="mt-6 border-l-2 border-ledger bg-card-surface pl-3 text-sm text-ledger">
              {error}
            </p>
          )}
          <Button type="button" onClick={onGoogle} disabled={pending} className="mt-8 w-full max-w-sm">
            {pending ? "Signing in…" : "Continue with Google"}
          </Button>
          <p className="mt-6 text-[12px] leading-[18px] text-ink-faint">
            You only ever see the documents you own or that were shared with you.
          </p>
        </div>
        <Link
          href="https://github.com/AIB1TAL0S/pane"
          className="mono text-[11px] text-ink-faint underline underline-hairline underline-offset-4 hover:text-ink-muted"
        >
          Open source on GitHub
        </Link>
      </section>
    </main>
  );
}
