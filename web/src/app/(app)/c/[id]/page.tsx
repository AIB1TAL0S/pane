"use client";

import { ArrowLeft, FileText } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, use } from "react";

import { NavTab, SignOut } from "@/components/pane/nav";
import { ThemeToggle } from "@/components/pane/theme-toggle";
import { Button } from "@/components/ui/button";
import { ApiError, type Chunk } from "@/lib/api/client";
import { useApi } from "@/lib/hooks";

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
  const api = useApi();
  const search = useSearchParams();
  const target = search.get("chunk");
  const [chunks, setChunks] = useState<Chunk[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrolled = useRef(false);

  useEffect(() => {
    if (!api) return;
    api
      .chunks(id)
      .then(setChunks)
      .catch((e) => setError(e instanceof ApiError ? e.message : "could not load this document"));
  }, [api, id]);

  // Wait for the cited chunk to exist in the DOM, then bring it into view once.
  useEffect(() => {
    if (!chunks || !target || scrolled.current) return;
    document.getElementById(`chunk-${target}`)?.scrollIntoView({ block: "center" });
    scrolled.current = true;
  }, [chunks, target]);

  if (chunks === null) {
    return (
      <Shell title="Document">
        <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>
      </Shell>
    );
  }
  if (chunks.length === 0) {
    return (
      <Shell title="Document">
        <p className="text-sm text-muted-foreground">
          {error ?? "This document has no readable content, or you do not have access to it."}
        </p>
      </Shell>
    );
  }

  const title = chunks[0].document_title;
  const pages = Map.groupBy(chunks, (c) => c.page);

  return (
    <Shell title={title}>
      <div className="mx-auto w-full max-w-3xl px-6 py-8" data-testid="source-chunks">
        {[...pages].map(([page, items]) => (
          <section key={page} className="mb-8">
            <h2 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground">Page {page}</h2>
            <div className="flex flex-col gap-3">
              {items.map((c) => (
                <article
                  key={c.id}
                  id={`chunk-${c.id}`}
                  data-testid="source-chunk"
                  className={
                    c.id === target
                      ? "rounded-2xl border border-ring bg-secondary/60 p-4"
                      : "rounded-2xl p-4"
                  }
                >
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{c.content}</p>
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
    <div className="flex min-h-dvh flex-col gap-4 p-4">
      <div className="backdrop" />
      <header className="flex items-center gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/chat">
            <ArrowLeft data-icon="inline-start" />
            Chat
          </Link>
        </Button>
        <div className="glass ml-auto flex items-center gap-2 rounded-2xl px-4 py-3">
          <NavTab href="/chat">Chat</NavTab>
          <NavTab href="/documents">Documents</NavTab>
          <ThemeToggle />
          <SignOut />
        </div>
      </header>
      <main className="glass flex-1 rounded-2xl">
        <div className="sticky top-4 flex items-center gap-2 border-b border-border/60 px-6 py-3">
          <FileText className="size-4 text-muted-foreground" />
          <h1 className="truncate text-sm font-medium">{title}</h1>
        </div>
        {children}
      </main>
    </div>
  );
}
