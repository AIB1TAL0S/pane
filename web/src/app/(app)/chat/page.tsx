"use client";

import { ArrowUp, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import { Answer } from "@/components/pane/answer";
import { ConversationList } from "@/components/pane/conversation-list";
import { AppShell } from "@/components/pane/app-shell";
import { Button } from "@/components/ui/button";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import type { ChatMessage } from "@/lib/types";
import { cn } from "cn";
import type { GenericId as Id } from "convex/values";
import { useMutation, useQuery } from "convex/react";

export default function ChatPage() {
  return (
    <Suspense fallback={null}>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const router = useRouter();
  const search = useSearchParams();
  const activeId = search.get("c");
  // The Convex access token from the Better Auth session (the same call the
  // provider uses), sent as a Bearer to the deployment's http action.
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    authClient.convex.token({ fetchOptions: { throw: false } }).then((r) => setToken(r.data?.token ?? null));
  }, []);

  const conversations = useQuery(api.conversations.listConversations) ?? [];
  // A new conversation (no id yet) has no messages and needs no fetch.
  const messages = useQuery(
    api.conversations.listMessages,
    activeId === null ? "skip" : { conversationId: activeId as Id<"conversations"> },
  );
  const settings = useQuery(api.users.getAiSettings);
  const deleteConversation = useMutation(api.conversations.deleteConversation);

  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const abort = useRef<AbortController | null>(null);

  // While the answer streams, the user's question is only local: the backend
  // persists it with the answer when the stream finishes.
  const shown: ChatMessage[] =
    pendingQuestion === null
      ? (messages ?? [])
      : [...(messages ?? []), { _id: "pending", role: "user", content: pendingQuestion, _creationTime: 0 }];

  const send = useCallback(async () => {
    const question = draft.trim();
    if (!question || busy || token === null) return;
    setBusy(true);
    setDraft("");
    setStreaming("");
    setPendingQuestion(question);
    abort.current = new AbortController();
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_CONVEX_SITE_URL}/chat/stream`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ question, conversationId: activeId }),
        cache: "no-store",
        signal: abort.current.signal,
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(typeof err.detail === "string" ? err.detail : res.statusText);
      }

      let text = "";
      let buffer = "";
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        // SSE frames end with a blank line; keep a partial trailing frame in the buffer.
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          let event = "message";
          const data: string[] = [];
          for (const line of frame.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice(7);
            else if (line.startsWith("data: ")) data.push(line.slice(6));
          }
          if (!data.length) continue;
          const payload = data.join("\n");
          switch (event) {
            case "token":
              text += JSON.parse(payload) as string;
              setStreaming(text);
              break;
            case "done": {
              const { conversationId } = JSON.parse(payload) as { conversationId: string };
              if (conversationId !== activeId) router.replace(`/chat?c=${conversationId}`, { scroll: false });
              break;
            }
            case "error":
              throw new Error(JSON.parse(payload) as string);
          }
        }
      }
    } catch (e) {
      if (!abort.current?.signal.aborted) {
        toast.error(e instanceof Error ? e.message : "the answer failed");
      }
    } finally {
      setBusy(false);
      setStreaming(null);
      setPendingQuestion(null);
      abort.current = null;
    }
  }, [token, draft, busy, activeId, router]);

  const onDelete = useCallback(
    async (id: string) => {
      await deleteConversation({ conversationId: id as Id<"conversations"> });
      if (id === activeId) router.replace("/chat");
    },
    [deleteConversation, activeId, router],
  );

  return (
    <AppShell title="Chat">
      <div className="mt-6 flex flex-1 flex-col lg:flex-row lg:gap-10">
        <aside
          // Closed: out of the a11y tree and the tab order, not just visually hidden.
          aria-hidden={!sidebarOpen}
          inert={!sidebarOpen}
          className={cn(
            "flex shrink-0 flex-col gap-3 lg:w-64 lg:border-r lg:border-hairline lg:pr-8",
            !sidebarOpen && "lg:w-0 lg:overflow-hidden lg:border-0 lg:pr-0 lg:opacity-0",
            sidebarOpen && "lg:opacity-100",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="mono text-[11px] font-medium text-ink-muted">Conversations</span>
            <Button variant="ghost" size="icon-xs" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar">
              <PanelLeftClose />
            </Button>
          </div>
          <Button variant="outline" onClick={() => router.push("/chat")} className="justify-start">
            <Plus data-icon="inline-start" />
            New chat
          </Button>
          <ConversationList conversations={conversations} activeId={activeId} onDelete={onDelete} />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-2">
            {!sidebarOpen && (
              <Button variant="ghost" size="icon-xs" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">
                <PanelLeftOpen />
              </Button>
            )}
            <h2 className="truncate text-[14px] font-medium text-ink">
              {conversations.find((c) => c._id === activeId)?.title ?? "New chat"}
            </h2>
          </header>

          {settings?.hasKey === false && (
            <p role="status" className="mt-4 border-l-2 border-ledger pl-3 text-[13px] leading-[20px] text-ink-muted">
              Add an AI provider key before asking questions.{" "}
              <Link href="/settings" className="font-medium text-ink underline underline-offset-4 hover:underline">
                Open settings
              </Link>
            </p>
          )}

          <MessageScrollerProvider autoScroll>
          <MessageScroller className="mt-4 min-h-0 flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="flex flex-col gap-6 pt-2">
                {messages === undefined && activeId !== null ? (
                  <p className="text-[13px] text-ink-muted">Loading…</p>
                ) : shown.length === 0 && streaming === null ? (
                  <EmptyState onPick={setDraft} />
                ) : (
                  shown.map((m) => <Row key={m._id} m={m} />)
                )}
                {streaming !== null && (
                  <div className="flex items-start gap-3">
                    <span className="mono mt-0.5 w-4 shrink-0 text-[11px] text-ink-faint">A</span>
                    <p className="streaming-caret flex-1 text-[14px] leading-[22px] text-ink">
                      <Answer text={streaming} citations={[]} />
                    </p>
                  </div>
                )}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="mt-4 flex items-end gap-2 border-t border-hairline pt-4"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask about your documents"
              aria-label="Question"
              className="h-9 flex-1 border border-hairline bg-card-surface px-3 text-[14px] text-ink outline-none placeholder:text-ink-faint focus:border-ink"
              disabled={busy}
            />
            <Button type="submit" size="icon" disabled={busy || !draft.trim()} aria-label="Send">
              <ArrowUp />
            </Button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}

function Row({ m }: { m: ChatMessage }) {
  const letter = m.role === "user" ? "Q" : "A";
  return (
    <div className="grid grid-cols-[16px_1fr] items-start gap-3">
      <span className="mono mt-0.5 text-[11px] font-medium text-ink-faint">{letter}</span>
      {m.role === "user" ? (
        <p className="text-[14px] font-medium leading-[22px] text-ink">{m.content}</p>
      ) : (
        <div className="text-[14px] leading-[22px] text-ink">
          <Answer text={m.content} citations={m.citations ?? []} />
        </div>
      )}
    </div>
  );
}

function EmptyState({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="flex flex-col gap-6 py-10">
      <div>
        <p className="display text-[2rem]">Ask your documents</p>
        <p className="mt-2 max-w-md text-[14px] leading-[22px] text-ink-muted">
          Answers cite the passages they came from. You only ever see documents you have access to.
        </p>
      </div>
      <ol className="flex flex-col">
        {["Summarize my documents", "What do they say about deadlines?", "Compare the key terms"].map((q, i) => (
          <li key={q} className="border-t border-hairline last:border-b">
            <button type="button" onClick={() => onPick(q)} className="flex w-full items-baseline gap-3 py-3 text-left hover:text-ink-muted">
              <span className="mono text-[11px] text-ink-faint">0{i + 1}</span>
              <span className="text-[14px] text-ink">{q}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
