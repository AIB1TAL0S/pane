"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";

import type { Conversation } from "@/lib/api/client";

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
        <p className="px-4 py-2 text-xs text-muted-foreground">No conversations yet.</p>
      )}
      {conversations.map((c) => (
        <div key={c.id} className="group flex items-center gap-1 rounded-full">
          <Link
            href={`/chat?c=${c.id}`}
            aria-current={c.id === activeId ? "page" : undefined}
            className="min-w-0 flex-1 truncate rounded-full px-4 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
          >
            {c.title}
          </Link>
          <button
            type="button"
            aria-label={`Delete ${c.title}`}
            onClick={() => onDelete(c.id)}
            className="neu-icon mr-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </nav>
  );
}
