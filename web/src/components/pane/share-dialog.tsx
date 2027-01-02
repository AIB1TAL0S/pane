"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

import { api } from "../../../convex/_generated/api";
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
import type { GenericId as Id } from "convex/values";
import { useMutation, useQuery } from "convex/react";

/** Share-by-email dialog: lists current viewers, adds one by email, removes on click. */
export function ShareDialog({ docId, onClose }: { docId: Id<"documents">; onClose: () => void }) {
  const shares = useQuery(api.documents.listShares, { documentId: docId });
  const share = useMutation(api.documents.share);
  const unshare = useMutation(api.documents.unshare);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await share({ documentId: docId, email: email.trim() });
      setEmail("");
    } catch (err) {
      setError(errorMessage(err, "could not share"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(userId: Id<"users">, label: string) {
    setBusy(true);
    try {
      await unshare({ documentId: docId, userId });
    } catch (err) {
      toast.error(errorMessage(err, `could not stop sharing with ${label}`));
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
          {shares === undefined ? (
            <li className="text-sm text-muted-foreground">Loading…</li>
          ) : shares.length === 0 ? (
            <li className="text-sm text-muted-foreground">Not shared with anyone yet.</li>
          ) : (
            shares.map((s) => {
              const label = s.email ?? s.name ?? s.userId;
              return (
                <li key={s.userId} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 truncate">{label}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Stop sharing with ${label}`}
                    disabled={busy}
                    onClick={() => void remove(s.userId, label)}
                  >
                    <X />
                  </Button>
                </li>
              );
            })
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
