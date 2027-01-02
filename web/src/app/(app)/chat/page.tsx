"use client";

import { ArrowUp, FileText, PanelLeftClose, PanelLeftOpen, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import { Answer } from "@/components/pane/answer";
import { ConversationList } from "@/components/pane/conversation-list";
import { SignOut } from "@/components/pane/nav";
import { ThemeToggle } from "@/components/pane/theme-toggle";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
  Message,
  MessageContent,
  MessageGroup,
} from "@/components/ui/message";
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
    <div className="flex h-dvh gap-4 p-4">
      <div className="backdrop" />
      <aside
        // Closed: out of the a11y tree and the tab order, not just visually hidden.
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        className={cn(
          "glass flex w-72 shrink-0 flex-col gap-3 rounded-2xl p-4 transition-[width,opacity] duration-200",
          !sidebarOpen && "w-0 overflow-hidden border-0 p-0 opacity-0",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h1 className="mr-auto px-2 text-base font-semibold tracking-tight">Pane</h1>
          <ThemeToggle />
          <Button variant="ghost" size="icon-sm" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar">
            <PanelLeftClose />
          </Button>
        </div>
        <Button variant="outline" onClick={() => router.push("/chat")} className="justify-start">
          <Plus data-icon="inline-start" />
          New chat
        </Button>
        <Button variant="outline" asChild className="justify-start">
          <Link href="/documents">
            <FileText data-icon="inline-start" />
            Documents
          </Link>
        </Button>
        <Button variant="outline" asChild className="justify-start">
          <Link href="/settings">
            <Settings data-icon="inline-start" />
            Settings
          </Link>
        </Button>
        <ConversationList conversations={conversations} activeId={activeId} onDelete={onDelete} />
        <SignOut />
      </aside>

      <main className="glass flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
          {!sidebarOpen && (
            <Button variant="ghost" size="icon-sm" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">
              <PanelLeftOpen />
            </Button>
          )}
          <h2 className="truncate text-sm font-medium">
            {conversations.find((c) => c._id === activeId)?.title ?? "New chat"}
          </h2>
        </header>

        {settings?.hasKey === false && (
          <p role="status" className="mx-auto w-full max-w-3xl px-6 pt-4 text-sm text-muted-foreground">
            Add an AI provider key before asking questions.{" "}
            <Link href="/settings" className="font-medium text-foreground underline-offset-4 hover:underline">
              Open settings
            </Link>
          </p>
        )}

        <MessageScrollerProvider autoScroll>
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport className="mx-auto w-full max-w-3xl">
            <MessageScrollerContent className="flex flex-col gap-6 px-6 pt-8">
              {messages === undefined && activeId !== null ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : shown.length === 0 && streaming === null ? (
                <EmptyState onPick={setDraft} />
              ) : (
                shown.map((m) => <Row key={m._id} m={m} />)
              )}
              {streaming !== null && (
                <MessageGroup>
                  <Message align="start">
                    <MessageContent>
                      <Bubble variant="ghost">
                        <BubbleContent>
                          <span className="streaming-caret whitespace-pre-wrap">
                            <Answer text={streaming} citations={[]} />
                          </span>
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>
                </MessageGroup>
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
          className="mx-auto flex w-full max-w-3xl items-end gap-3 px-4 pb-4"
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask your documents…"
            aria-label="Question"
            className="neu flex-1 rounded-2xl bg-transparent px-4 py-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            disabled={busy}
          />
          <Button type="submit" size="icon" disabled={busy || !draft.trim()} aria-label="Send">
            <ArrowUp />
          </Button>
        </form>
      </main>
    </div>
  );
}

function Row({ m }: { m: ChatMessage }) {
  if (m.role === "user") {
    return (
      <MessageGroup>
        <Message align="end">
          <MessageContent>
            <Bubble variant="secondary" align="end">
              <BubbleContent>{m.content}</BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      </MessageGroup>
    );
  }
  return (
    <MessageGroup>
      <Message align="start">
        <MessageContent>
          <Bubble variant="ghost">
            <BubbleContent>
              <div className="whitespace-pre-wrap text-sm leading-relaxed">
                <Answer text={m.content} citations={m.citations ?? []} />
              </div>
            </BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    </MessageGroup>
  );
}

function EmptyState({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 py-20 text-center">
      <p className="text-lg font-medium">Ask your documents</p>
      <p className="mx-auto max-w-md text-sm text-muted-foreground">
        Answers cite the passages they came from. You only ever see documents you have access to.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {["Summarize my documents", "What do they say about deadlines?", "Compare the key terms"].map((q) => (
          <button key={q} type="button" onClick={() => onPick(q)} className="neu rounded-full px-4 py-2 text-xs">
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}
