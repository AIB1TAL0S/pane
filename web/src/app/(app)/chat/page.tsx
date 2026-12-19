"use client";

import { ArrowUp, FileText, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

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
import {
  ApiError,
  type Conversation,
  type Message as ChatMessage,
} from "@/lib/api/client";
import { useApi } from "@/lib/hooks";
import { cn } from "cn";

export default function ChatPage() {
  return (
    <Suspense fallback={null}>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const api = useApi();
  const router = useRouter();
  const search = useSearchParams();
  const activeId = search.get("c");

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const abort = useRef<AbortController | null>(null);

  const loadConversations = useCallback(
    () => api?.conversations().then(setConversations, () => {}),
    [api],
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // `key` on the state: switching conversations must not show the previous one's messages.
  const [loaded, setLoaded] = useState<{ id: string | null; messages: ChatMessage[] } | null>(null);
  // A new conversation (no id yet) has no messages and needs no fetch.
  const messages = activeId === null ? [] : loaded?.id === activeId ? loaded.messages : null;

  useEffect(() => {
    if (!api || !activeId) return;
    let stale = false;
    api.messages(activeId).then(
      (m) => {
        if (!stale) setLoaded({ id: activeId, messages: m });
      },
      () => {
        if (!stale) setLoaded({ id: activeId, messages: [] });
      },
    );
    return () => {
      stale = true;
    };
  }, [api, activeId]);


  const send = useCallback(async () => {
    const question = draft.trim();
    if (!api || !question || busy) return;
    setBusy(true);
    setDraft("");
    setStreaming("");
    const base = messages ?? [];
    setLoaded({
      id: activeId,
      messages: [
        ...base,
        { id: crypto.randomUUID(), role: "user", content: question, citations: null, created_at: new Date().toISOString() },
      ],
    });
    abort.current = new AbortController();
    try {
      const gen = api.chat(question, activeId, abort.current.signal);
      let text = "";
      while (true) {
        const { value, done } = await gen.next();
        if (done) {
          setStreaming(null);
          setLoaded((cur) => ({
            id: activeId,
            messages: [
              ...(cur?.id === activeId ? cur.messages : []),
              { id: crypto.randomUUID(), role: "assistant", content: text, citations: value.citations, created_at: new Date().toISOString() },
            ],
          }));
          if (value.conversationId !== activeId) router.replace(`/chat?c=${value.conversationId}`, { scroll: false });
          void loadConversations();
          break;
        }
        text += value;
        setStreaming(text);
      }
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 0 && abort.current?.signal.aborted)) {
        toast.error(e instanceof ApiError ? e.message : "the answer failed");
      }
    } finally {
      setBusy(false);
      setStreaming(null);
      abort.current = null;
    }
  }, [api, draft, busy, messages, activeId, router, loadConversations]);

  const onDelete = useCallback(
    async (id: string) => {
      await api!.deleteConversation(id);
      setConversations((cs) => cs.filter((c) => c.id !== id));
      if (id === activeId) router.replace("/chat");
    },
    [api, activeId, router],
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
          <h2 className="truncate text-sm font-medium">{conversations.find((c) => c.id === activeId)?.title ?? "New chat"}</h2>
        </header>

        <MessageScrollerProvider autoScroll>
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport className="mx-auto w-full max-w-3xl">
            <MessageScrollerContent className="flex flex-col gap-6 px-6 pt-8">
              {messages === null ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : messages.length === 0 && streaming === null ? (
                <EmptyState onPick={setDraft} />
              ) : (
                messages.map((m) => <Row key={m.id} m={m} />)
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
