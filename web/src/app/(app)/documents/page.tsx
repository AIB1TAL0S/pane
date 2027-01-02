"use client";

import { ExternalLink, FileText, Share2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

import { api } from "../../../../convex/_generated/api";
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
import type { GenericId as Id } from "convex/values";
import { useConvex, useMutation, useQuery } from "convex/react";

export default function DocumentsPage() {
  const convex = useConvex();
  const docs = useQuery(api.documents.listDocuments);
  const generateUploadUrl = useMutation(api.documents.generateUploadUrl);
  const createDocument = useMutation(api.documents.createDocument);
  const deleteDocument = useMutation(api.documents.deleteDocument);
  const [sharing, setSharing] = useState<Id<"documents"> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** The stored file's signed URL, minted on demand and only for documents you can read. */
  async function open(d: Id<"documents">, filename: string) {
    try {
      const url = await convex.query(api.documents.getStorageUrl, { documentId: d });
      if (url) window.open(url, "_blank", "noopener");
    } catch (err) {
      toast.error(errorMessage(err, `could not open ${filename}`));
    }
  }

  /** Store the file, then register it; the list updates live as ingest runs. */
  async function upload(file: File) {
    const postUrl = await generateUploadUrl();
    const res = await fetch(postUrl, { method: "POST", body: file });
    const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
    await createDocument({
      storageId,
      title: file.name.replace(/\.[^.]+$/, ""),
      filename: file.name,
    });
  }

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4">
      <div className="backdrop" />
      <header className="glass flex items-center gap-2 rounded-2xl px-4 py-3">
        <h1 className="mr-auto text-base font-semibold tracking-tight">Pane</h1>
        <NavTab href="/chat">Chat</NavTab>
        <NavTab href="/documents">Documents</NavTab>
        <NavTab href="/settings">Settings</NavTab>
        <ThemeToggle />
        <SignOut />
      </header>

      <main className="glass mx-auto flex w-full max-w-4xl flex-1 flex-col rounded-2xl p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Documents</h2>
            <p className="text-sm text-muted-foreground">Upload, then share with specific people.</p>
          </div>
          <Button onClick={() => fileInput.current?.click()} data-testid="upload-button">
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
                  toast.error(errorMessage(err, "upload failed"), { id: toastId });
                }
              }}
            />
            Upload
          </Button>
        </div>

        {docs === undefined ? (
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
              <li key={d._id} className="neu-inset flex items-center gap-3 rounded-2xl p-4" data-testid="doc-row">
                <FileText className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <Link href={`/c/${d._id}`} className="font-medium hover:underline">
                    {d.title}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {d.status === "ready" && d.pageCount != null && `${d.pageCount} page${d.pageCount === 1 ? "" : "s"} · `}
                    {d.chunkCount ?? 0} chunks · {d.role}
                    {d.status === "error" && d.error && ` · ${d.error}`}
                  </p>
                </div>
                {d.status === "error" && <Badge variant="destructive">failed</Badge>}
                {d.status === "uploading" && <Badge>processing</Badge>}
                {d.status === "ready" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Open ${d.filename}`}
                    onClick={() => void open(d._id, d.filename)}
                  >
                    <ExternalLink />
                  </Button>
                )}
                {d.role === "owner" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Share ${d.title}`}
                    data-testid={`share-${d._id}`}
                    onClick={() => setSharing(d._id)}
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
                        await deleteDocument({ documentId: d._id });
                      } catch (err) {
                        toast.error(errorMessage(err, "could not delete"));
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

      {sharing && <ShareDialog docId={sharing} onClose={() => setSharing(null)} />}
    </div>
  );
}
