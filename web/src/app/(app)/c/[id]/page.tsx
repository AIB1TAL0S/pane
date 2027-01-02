"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, use } from "react";

import { api } from "../../../../../convex/_generated/api";
import { AppShell } from "@/components/pane/app-shell";
import { Button } from "@/components/ui/button";
import type { GenericId as Id } from "convex/values";
import { useQuery } from "convex/react";

/** Document reader: every chunk in order, grouped by page, scrolled to `?chunk=`. */
export default function SourcePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={null}>
      <Source params={params} />
    </Suspense>
  );
}

function Source({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const documentId = id as Id<"documents">;
  const search = useSearchParams();
  const target = search.get("chunk");
  const doc = useQuery(api.documents.getDocument, { documentId });
  const chunks = useQuery(api.documents.listChunks, { documentId });
  const scrolled = useRef(false);

  // Wait for the cited chunk to exist in the DOM, then bring it into view once.
  useEffect(() => {
    if (!chunks || !target || scrolled.current) return;
    document.getElementById(`chunk-${target}`)?.scrollIntoView({ block: "center" });
    scrolled.current = true;
  }, [chunks, target]);

  if (doc === undefined || chunks === undefined) {
    return (
      <Shell title="Document">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </Shell>
    );
  }
  if (doc === null || chunks === null) {
    return (
      <Shell title="Document">
        <p className="text-sm text-muted-foreground">This document does not exist or you do not have access to it.</p>
      </Shell>
    );
  }
  if (chunks.length === 0) {
    return (
      <Shell title={doc.title}>
        <p className="text-sm text-muted-foreground">This document has no readable content yet.</p>
      </Shell>
    );
  }

  const pages = Map.groupBy(chunks, (c) => c.page);

  return (
    <Shell title={doc.title}>
      <div className="mt-8 flex flex-col" data-testid="source-chunks">
        {[...pages].map(([page, items]) => (
          <section key={page} className="grid gap-6 border-t border-hairline py-6 lg:grid-cols-[120px_1fr]">
            <h2 className="mono text-[11px] font-medium text-ink-muted">Page {page}</h2>
            <div className="flex flex-col gap-4">
              {items.map((c) => (
                <article
                  key={c._id}
                  id={`chunk-${c._id}`}
                  data-testid="source-chunk"
                  className={
                    c._id === target
                      ? "border-l-2 border-ledger bg-card-surface py-2 pr-4 pl-4"
                      : "py-2 pr-4 pl-4"
                  }
                >
                  <p className="text-[14px] leading-[22px] text-ink">{c.text}</p>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AppShell title={title}>
      <div className="mt-3 flex items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/chat">
            <ArrowLeft data-icon="inline-start" />
            Back to chat
          </Link>
        </Button>
      </div>
      {children}
    </AppShell>
  );
}
