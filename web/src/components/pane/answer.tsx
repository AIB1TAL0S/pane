"use client";

import * as HoverCard from "@radix-ui/react-hover-card";
import Link from "next/link";

import type { Citation } from "@/lib/types";

/**
 * Renders answer text with [n] markers as citation chips: the small ledger-red squares that
 * are Pane's signature. Each chip hovers a preview of the cited passage; clicking opens the
 * source viewer scrolled to the chunk.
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
          href={`/c/${c.documentId}?chunk=${c.chunkId}`}
          className="citation-chip"
          data-testid="citation-chip"
        >
          {c.n}
        </Link>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          align="start"
          className="z-50 w-80 border border-hairline bg-card-surface p-4 text-sm text-ink duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=bottom]:slide-in-from-bottom-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2"
        >
          <p className="line-clamp-6 whitespace-pre-line leading-[20px] text-ink">{c.snippet}</p>
          <p className="mono mt-3 border-t border-hairline pt-2 text-[11px] text-ink-muted">
            {c.documentTitle} · p. {c.page}
          </p>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
