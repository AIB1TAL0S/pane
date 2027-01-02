"use client";

import { ExternalLink, Share2, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

import { api } from "../../../../convex/_generated/api";
import { AppShell } from "@/components/pane/app-shell";
import { ShareDialog } from "@/components/pane/share-dialog";
import { Button } from "@/components/ui/button";
import type { GenericId as Id } from "convex/values";
import { useConvex, useMutation, useQuery } from "convex/react";

const ACCEPT = ".pdf,.txt,.md,application/pdf,text/plain,text/markdown";

export default function DocumentsPage() {
  const convex = useConvex();
  const docs = useQuery(api.documents.listDocuments);
  const generateUploadUrl = useMutation(api.documents.generateUploadUrl);
  const createDocument = useMutation(api.documents.createDocument);
  const deleteDocument = useMutation(api.documents.deleteDocument);
  const [sharing, setSharing] = useState<Id<"documents"> | null>(null);
  const [dragging, setDragging] = useState(false);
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

  async function onFile(file: File | undefined) {
    if (!file) return;
    const toastId = toast.loading(`Reading ${file.name}…`);
    try {
      await upload(file);
      toast.success(`Added ${file.name}`, { id: toastId });
    } catch (err) {
      toast.error(errorMessage(err, "upload failed"), { id: toastId });
    }
  }

  const input = (
    <input
      ref={fileInput}
      type="file"
      accept={ACCEPT}
      multiple
      className="hidden"
      data-testid="file-input"
      onChange={(e) => {
        void Promise.all(Array.from(e.target.files ?? []).map(onFile));
        e.target.value = "";
      }}
    />
  );

  return (
    <AppShell title="Documents">
      <div className="mt-2 flex items-end justify-between gap-4">
        <p className="text-[14px] leading-[22px] text-ink-muted">Upload, then share with specific people.</p>
        <Button onClick={() => fileInput.current?.click()} data-testid="upload-button">
          <Upload data-icon="inline-start" />
          Upload
        </Button>
      </div>

      {docs === undefined ? (
        <p className="mt-8 text-sm text-ink-muted">Loading…</p>
      ) : docs.length === 0 ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Drop a PDF, Markdown or text file, or press Enter to choose one"
          data-testid="dropzone"
          onClick={() => fileInput.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInput.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void Promise.all(Array.from(e.dataTransfer.files).map(onFile));
          }}
          className={`mt-6 flex cursor-pointer flex-col items-center justify-center gap-3 border border-dashed px-6 py-20 text-center transition-colors ${
            dragging ? "border-ink bg-card-surface" : "border-ink-faint hover:border-ink hover:bg-card-surface"
          }`}
        >
          <span className="display text-[1.5rem]">No documents yet</span>
          <span className="max-w-sm text-[13px] leading-[20px] text-ink-muted">
            Drop a PDF, Markdown or text file here. Pane keeps the page numbers so answers can cite them.
          </span>
          <span className="mono mt-1 text-[11px] text-ink-faint">PDF · MD · TXT</span>
        </div>
      ) : (
        <ul className="mt-6 flex flex-col" data-testid="doc-list">
          {docs.map((d) => (
            <li
              key={d._id}
              data-testid="doc-row"
              className="group grid grid-cols-[1fr_auto] items-center gap-4 border-t border-hairline py-3 last:border-b"
              onDragOver={(e) => e.preventDefault()}
            >
              <div className="min-w-0">
                <Link href={`/c/${d._id}`} className="text-[14px] font-medium leading-[20px] text-ink hover:underline">
                  {d.title}
                </Link>
                <p className="mono mt-0.5 truncate text-[11px] leading-[16px] text-ink-muted">
                  {d.status === "ready" && d.pageCount != null && `${d.pageCount} p. · `}
                  {d.chunkCount ?? 0} chunks · {d.role}
                  {d.status === "error" && d.error && ` · ${d.error}`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {d.status === "error" && <span className="mono rounded-sm px-1.5 py-0.5 text-[10px] text-ledger">failed</span>}
                {d.status === "uploading" && <span className="mono rounded-sm border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted">processing</span>}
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
              </div>
            </li>
          ))}
        </ul>
      )}
      {input}

      {sharing && <ShareDialog docId={sharing} onClose={() => setSharing(null)} />}
    </AppShell>
  );
}
