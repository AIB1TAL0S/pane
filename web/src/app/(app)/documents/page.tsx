"use client";

import { ExternalLink, FileText, Share2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ShareDialog } from "@/components/pane/share-dialog";
import { NavTab, SignOut } from "@/components/pane/nav";
import { ThemeToggle } from "@/components/pane/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ApiError } from "@/lib/api/client";
import { useApi, useDocuments } from "@/lib/hooks";

export default function DocumentsPage() {
  const api = useApi();
  const { docs, error, upload, remove } = useDocuments(api);
  const [sharing, setSharing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4">
      <div className="backdrop" />
      <header className="glass flex items-center gap-2 rounded-2xl px-4 py-3">
        <h1 className="mr-auto text-base font-semibold tracking-tight">Pane</h1>
        <NavTab href="/chat">Chat</NavTab>
        <NavTab href="/documents">Documents</NavTab>
        <ThemeToggle />
        <SignOut />
      </header>

      <main className="glass mx-auto flex w-full max-w-4xl flex-1 flex-col rounded-2xl p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Documents</h2>
            <p className="text-sm text-muted-foreground">Upload, then share with specific people.</p>
          </div>
          <Button
            onClick={() => fileInput.current?.click()}
            disabled={!api}
            data-testid="upload-button"
          >
            <input
              ref={fileInput}
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              className="hidden"
              data-testid="file-input"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const toastId = toast.loading(`Reading ${file.name}…`);
                try {
                  await upload(file);
                  toast.success(`Added ${file.name}`, { id: toastId });
                } catch (err) {
                  toast.error(err instanceof ApiError ? err.message : "upload failed", { id: toastId });
                }
              }}
            />
            Upload
          </Button>
        </div>

        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
        {docs === null ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading…</p>
        ) : docs.length === 0 ? (
          <Empty className="mt-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText />
              </EmptyMedia>
              <EmptyTitle>No documents yet</EmptyTitle>
              <EmptyDescription>Upload a PDF, Markdown or text file to start asking questions.</EmptyDescription>
            </EmptyHeader>
            <Button variant="outline" onClick={() => fileInput.current?.click()}>
              Choose a file
            </Button>
          </Empty>
        ) : (
          <ul className="mt-6 flex flex-col gap-3" data-testid="doc-list">
            {docs.map((d) => (
              <li key={d.id} className="neu-inset flex items-center gap-3 rounded-2xl p-4" data-testid="doc-row">
                <FileText className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <Link href={`/c/${d.id}`} className="font-medium hover:underline">
                    {d.title}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {d.status === "ready" && d.page_count != null && `${d.page_count} page${d.page_count === 1 ? "" : "s"} · `}
                    {d.chunk_count ?? 0} chunks · {d.role}
                    {d.status === "failed" && d.error && ` · ${d.error}`}
                  </p>
                </div>
                {d.status === "failed" && <Badge variant="destructive">failed</Badge>}
                {d.status === "processing" && <Badge>processing</Badge>}
                {d.status === "pending" && <Badge>pending</Badge>}
                {d.status === "ready" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Open ${d.filename}`}
                    onClick={async () => {
                      if (!api) return;
                      try {
                        window.open((await api.documentUrl(d.id)).url, "_blank", "noopener");
                      } catch (err) {
                        toast.error(err instanceof ApiError ? err.message : "could not open the file");
                      }
                    }}
                  >
                    <ExternalLink />
                  </Button>
                )}
                {d.role === "owner" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Share ${d.title}`}
                    data-testid={`share-${d.id}`}
                    onClick={() => setSharing(d.id)}
                  >
                    <Share2 />
                  </Button>
                )}
                {d.role === "owner" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${d.title}`}
                    onClick={async () => {
                      try {
                        await remove(d.id);
                      } catch (err) {
                        toast.error(err instanceof ApiError ? err.message : "could not delete");
                      }
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>

      {api && sharing && (
        <ShareDialog
          api={api}
          docId={sharing}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  );
}
