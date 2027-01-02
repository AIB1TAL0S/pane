"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";

import type { Doc } from "../../../convex/_generated/dataModel";

type Conversation = Doc<"conversations">;

export function ConversationList({
  conversations,
  activeId,
  onDelete,
}: {
  conversations: Conversation[];
  activeId: string | null;
  onDelete: (id: string) => void;
}) {
  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {conversations.length === 0 && (
        <p className="px-2 py-1.5 text-[12px] text-ink-muted">No conversations yet.</p>
      )}
      {conversations.map((c) => (
        <div key={c._id} className="group flex items-center gap-1">
          <Link
            href={`/chat?c=${c._id}`}
            aria-current={c._id === activeId ? "page" : undefined}
            className="min-w-0 flex-1 truncate px-2 py-1.5 text-[13px] text-ink-muted transition-colors hover:text-ink aria-[current=page]:bg-card-surface aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_0_0_1px_var(--hairline)]"
          >
            {c.title}
          </Link>
          <button
            type="button"
            aria-label={`Delete ${c.title}`}
            onClick={() => onDelete(c._id)}
            className="neu-icon mr-1 size-6 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </nav>
  );
}
