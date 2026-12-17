"use client";

import * as HoverCard from "@radix-ui/react-hover-card";
import Link from "next/link";

import type { Citation } from "@/lib/api/client";

/**
 * Renders answer text with [n] markers as glass citation chips. Each chip hovers a glass preview
 * of the cited passage; clicking opens the source viewer scrolled to the chunk.
 */
export function Answer({ text, citations }: { text: string; citations: Citation[] }) {
  const byN = new Map(citations.map((c) => [c.n, c]));
  const parts = text.split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = /^\[(\d+)\]$/.exec(part);
        if (!m) return part;
        const c = byN.get(Number(m[1]));
        if (!c) return part;
        return <CitationChip key={i} c={c} />;
      })}
    </>
  );
}

export function CitationChip({ c }: { c: Citation }) {
  return (
    <HoverCard.Root openDelay={200} closeDelay={100}>
      <HoverCard.Trigger asChild>
        <Link
          href={`/c/${c.document_id}?chunk=${c.chunk_id}`}
          className="citation-chip inline-flex items-center gap-1 align-baseline"
          data-testid="citation-chip"
        >
          {c.n}
        </Link>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          align="start"
          className="z-50 w-80 glass rounded-2xl p-4 text-sm text-popover-foreground shadow-lg/0 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=bottom]:slide-in-from-bottom-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2"
        >
          <p className="line-clamp-6 whitespace-pre-line text-muted-foreground">{c.snippet}</p>
          <p className="mt-3 text-xs font-medium text-foreground">
            {c.document_title}
            <span className="text-muted-foreground"> · p. {c.page}</span>
          </p>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
