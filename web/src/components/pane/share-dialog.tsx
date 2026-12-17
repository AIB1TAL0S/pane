"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Api, ApiError, type Share } from "@/lib/api/client";

/** Share-by-email dialog: lists current viewers, adds one by email, removes on click. */
export function ShareDialog({
  api,
  docId,
  onClose,
}: {
  api: Api;
  docId: string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [shares, setShares] = useState<Share[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setShares(await api.shares(docId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "could not load shares");
    }
  }
  if (shares === null && error === null) load();

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.share(docId, email.trim());
      setEmail("");
      setShares(await api.shares(docId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "could not share");
    } finally {
      setBusy(false);
    }
  }

  async function remove(userId: string) {
    setBusy(true);
    try {
      await api.unshare(docId, userId);
      setShares((s) => s!.filter((x) => x.user_id !== userId));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "could not unshare");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>Share this document</DialogTitle>
          <DialogDescription>
            Only people listed here can read it. They need a Pane account with that email.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={add} className="flex items-center gap-2">
          <Input
            type="email"
            required
            placeholder="name@example.com"
            aria-label="Email to share with"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
          <Button type="submit" variant="outline" disabled={busy || !email.trim()}>
            Share
          </Button>
        </form>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <ul className="flex flex-col gap-1" data-testid="share-list">
          {shares === null ? (
            <li className="text-sm text-muted-foreground">Loading…</li>
          ) : shares.length === 0 ? (
            <li className="text-sm text-muted-foreground">Not shared with anyone yet.</li>
          ) : (
            shares.map((s) => (
              <li key={s.user_id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate">{s.email ?? s.user_id}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Stop sharing with ${s.email ?? s.user_id}`}
                  disabled={busy}
                  onClick={() => remove(s.user_id)}
                >
                  <X />
                </Button>
              </li>
            ))
          )}
        </ul>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


