"use client";

import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

import { api } from "../../../convex/_generated/api";
import { NavTab, SignOut } from "@/components/pane/nav";
import { ThemeToggle } from "@/components/pane/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AiSettings, ChatProvider, EmbedProvider } from "@/lib/types";
import { useAction, useQuery } from "convex/react";

/** Chat providers. Each serves `/chat/completions` (OpenAI-compatible). */
const CHAT_PROVIDERS: Record<ChatProvider, { label: string; baseUrl: string; chatModel: string }> = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", chatModel: "gpt-4o-mini" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", chatModel: "openai/gpt-4o-mini" },
  // Kilo's gateway has no embedding model; pair it with Jina below.
  kilo: { label: "Kilo Gateway", baseUrl: "https://ai-gateway.kilo.ai/api/v1", chatModel: "upstage/solar-mini-4-5-free" },
  custom: { label: "Custom (OpenAI-compatible)", baseUrl: "", chatModel: "" },
};

/** Embedding providers. Each serves `/embeddings`; the model must produce 1536-d vectors. */
const EMBED_PROVIDERS: Record<EmbedProvider, { label: string; baseUrl: string; embedModel: string }> = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", embedModel: "text-embedding-3-small" },
  // v4 defaults to 2048-d; Pane requests 1536 explicitly (Matryoshka).
  jina: { label: "Jina AI", baseUrl: "https://api.jina.ai/v1", embedModel: "jina-embeddings-v4" },
  custom: { label: "Custom (OpenAI-compatible)", baseUrl: "", embedModel: "" },
};

const field = "flex flex-col gap-2";
const selectClass =
  "neu h-10 w-full rounded-2xl bg-transparent px-4 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function known<T extends string>(value: string | undefined, table: Record<T, unknown>, fallback: T): T {
  return value !== undefined && value in table ? (value as T) : fallback;
}

export default function SettingsPage() {
  const settings = useQuery(api.users.getAiSettings);

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4">
      <div className="backdrop" />
      <header className="glass flex items-center gap-2 self-start rounded-2xl px-4 py-3">
        <h1 className="mr-auto text-base font-semibold tracking-tight">Pane</h1>
        <NavTab href="/chat">Chat</NavTab>
        <NavTab href="/documents">Documents</NavTab>
        <NavTab href="/settings">Settings</NavTab>
        <ThemeToggle />
        <SignOut />
      </header>

      <main className="glass mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 rounded-2xl p-6">
        {settings === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          // Keyed on the saved settings so a fresh save re-seeds the form from the server.
          <ProviderForm key={JSON.stringify(settings)} initial={settings} />
        )}
      </main>
    </div>
  );
}

/** The two provider cards. `initial` is the saved configuration (null when the caller has no profile). */
function ProviderForm({ initial }: { initial: AiSettings | null }) {
  const setAiKey = useAction(api.settings.setAiKey);
  // Seed from what is saved; absent or unknown providers fall back to the first preset.
  const chat: ChatProvider = known(initial?.provider, CHAT_PROVIDERS, "openai");
  const embed: EmbedProvider = known(initial?.embedProvider, EMBED_PROVIDERS, "jina");

  const [chatProvider, setChatProvider] = useState<ChatProvider>(chat);
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? CHAT_PROVIDERS[chat].baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [chatModel, setChatModel] = useState(initial?.chatModel ?? CHAT_PROVIDERS[chat].chatModel);

  const [embedProvider, setEmbedProvider] = useState<EmbedProvider>(embed);
  const [embedBaseUrl, setEmbedBaseUrl] = useState(initial?.embedBaseUrl ?? EMBED_PROVIDERS[embed].baseUrl);
  const [embedApiKey, setEmbedApiKey] = useState("");
  const [embedModel, setEmbedModel] = useState(initial?.embedModel ?? EMBED_PROVIDERS[embed].embedModel);

  const [saving, setSaving] = useState(false);

  function onChatProvider(next: ChatProvider) {
    setChatProvider(next);
    setBaseUrl(CHAT_PROVIDERS[next].baseUrl);
    setChatModel(CHAT_PROVIDERS[next].chatModel);
  }

  function onEmbedProvider(next: EmbedProvider) {
    setEmbedProvider(next);
    setEmbedBaseUrl(EMBED_PROVIDERS[next].baseUrl);
    setEmbedModel(EMBED_PROVIDERS[next].embedModel);
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await setAiKey({
        provider: chatProvider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        chatModel: chatModel.trim(),
        embedProvider,
        embedBaseUrl: embedBaseUrl.trim(),
        embedApiKey: embedApiKey.trim(),
        embedModel: embedModel.trim(),
      });
      setApiKey("");
      setEmbedApiKey("");
      toast.success("Settings saved");
    } catch (err) {
      toast.error(errorMessage(err, "could not save settings"));
    } finally {
      setSaving(false);
    }
  }

  const status = (have: boolean | undefined) => (have ? "Key saved" : "No key yet");

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4">
      <div className="backdrop" />
      <header className="glass flex items-center gap-2 self-start rounded-2xl px-4 py-3">
        <h1 className="mr-auto text-base font-semibold tracking-tight">Pane</h1>
        <NavTab href="/chat">Chat</NavTab>
        <NavTab href="/documents">Documents</NavTab>
        <NavTab href="/settings">Settings</NavTab>
        <ThemeToggle />
        <SignOut />
      </header>

      <main className="glass mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 rounded-2xl p-6">
        <form onSubmit={onSave} className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Chat model</CardTitle>
              <CardDescription>
                Answers your questions. Your key is stored encrypted and used only for your own chats.{" "}
                <span className={initial?.hasKey ? "text-foreground" : "text-muted-foreground"}>
                  {status(initial?.hasKey)}
                </span>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className={field}>
                <Label htmlFor="chatProvider">Provider</Label>
                <select
                  id="chatProvider"
                  value={chatProvider}
                  onChange={(e) => onChatProvider(e.target.value as ChatProvider)}
                  className={selectClass}
                >
                  {(Object.keys(CHAT_PROVIDERS) as ChatProvider[]).map((p) => (
                    <option key={p} value={p}>
                      {CHAT_PROVIDERS[p].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className={field}>
                <Label htmlFor="baseUrl">Base URL</Label>
                <Input
                  id="baseUrl"
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                />
              </div>
              <div className={field}>
                <Label htmlFor="apiKey">API key</Label>
                <Input
                  id="apiKey"
                  type="password"
                  autoComplete="off"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={initial?.hasKey ? "Saved — enter a new key to replace it" : "sk-…"}
                />
              </div>
              <div className={field}>
                <Label htmlFor="chatModel">Chat model</Label>
                <Input
                  id="chatModel"
                  required
                  value={chatModel}
                  onChange={(e) => setChatModel(e.target.value)}
                  placeholder="gpt-4o-mini"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Embedding model</CardTitle>
              <CardDescription>
                Turns your documents and questions into vectors for search. Needs a model that produces 1536-d
                vectors.{" "}
                <span className={initial?.hasEmbedKey ? "text-foreground" : "text-muted-foreground"}>
                  {status(initial?.hasEmbedKey)}
                </span>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className={field}>
                <Label htmlFor="embedProvider">Provider</Label>
                <select
                  id="embedProvider"
                  value={embedProvider}
                  onChange={(e) => onEmbedProvider(e.target.value as EmbedProvider)}
                  className={selectClass}
                >
                  {(Object.keys(EMBED_PROVIDERS) as EmbedProvider[]).map((p) => (
                    <option key={p} value={p}>
                      {EMBED_PROVIDERS[p].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className={field}>
                <Label htmlFor="embedBaseUrl">Base URL</Label>
                <Input
                  id="embedBaseUrl"
                  type="url"
                  required
                  value={embedBaseUrl}
                  onChange={(e) => setEmbedBaseUrl(e.target.value)}
                  placeholder="https://api.jina.ai/v1"
                />
              </div>
              <div className={field}>
                <Label htmlFor="embedApiKey">API key</Label>
                <Input
                  id="embedApiKey"
                  type="password"
                  autoComplete="off"
                  required
                  value={embedApiKey}
                  onChange={(e) => setEmbedApiKey(e.target.value)}
                  placeholder={initial?.hasEmbedKey ? "Saved — enter a new key to replace it" : "jina_… / sk-…"}
                />
              </div>
              <div className={field}>
                <Label htmlFor="embedModel">Embedding model</Label>
                <Input
                  id="embedModel"
                  required
                  value={embedModel}
                  onChange={(e) => setEmbedModel(e.target.value)}
                  placeholder="jina-embeddings-v4"
                />
              </div>
            </CardContent>
          </Card>

          <Button type="submit" disabled={saving} className="self-start">
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </form>
      </main>
    </div>
  );
}
