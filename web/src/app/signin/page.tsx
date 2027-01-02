"use client";

import { useState } from "react";

import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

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
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="backdrop" />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-2xl">Sign in to Pane</CardTitle>
          <CardDescription>Ask your documents. Only the ones you can see.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="button" onClick={onGoogle} disabled={pending} className="w-full">
            {pending ? "Signing in…" : "Continue with Google"}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Pane uses your Google account. No separate password to remember.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
