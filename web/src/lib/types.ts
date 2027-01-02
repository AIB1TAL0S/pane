// Shapes the Convex functions return, named once so the components that render them
// don't depend on the generated api module (which keeps tests and types light).

/** One numbered passage an answer cites. Field names match `messages.citations`. */
export type Citation = {
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  page: number;
  snippet: string;
};

export type ChatMessage = {
  _id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  _creationTime: number;
};

/** Chat providers the settings form knows defaults for. */
export type ChatProvider = "openai" | "openrouter" | "kilo" | "custom";

/** Embedding providers the settings form knows defaults for. Must produce 1536-d vectors. */
export type EmbedProvider = "openai" | "jina" | "custom";

/** What `users.getAiSettings` returns: the saved configuration, minus the keys.
 * Provider names are plain strings on the wire; the form narrows them to known names. */
export type AiSettings = {
  provider?: string;
  baseUrl?: string;
  chatModel?: string;
  hasKey: boolean;
  embedProvider?: string;
  embedBaseUrl?: string;
  embedModel?: string;
  hasEmbedKey: boolean;
};
