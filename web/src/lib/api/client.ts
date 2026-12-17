// Typed client for the FastAPI backend. Every call carries the user's Supabase access token;
// the API verifies it and runs every query under the caller's RLS.

export type Document = {
  id: string;
  title: string;
  filename: string;
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  page_count: number | null;
  chunk_count: number | null;
  created_at: string;
  role: "owner" | "viewer";
  owner_id: string;
};

export type Citation = {
  n: number;
  chunk_id: string;
  document_id: string;
  document_title: string;
  page: number;
  snippet: string;
};

export type Conversation = { id: string; title: string; created_at: string; updated_at: string };

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[] | null;
  created_at: string;
};

export type Share = { user_id: string; role: "viewer"; email: string | null };

export type Chunk = {
  id: string;
  ordinal: number;
  page: number;
  content: string;
  document_title: string;
  status: Document["status"];
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class Api {
  constructor(private readonly token: string) {}

  private headers() {
    return { authorization: `Bearer ${this.token}`, "content-type": "application/json" };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}${path}`, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, typeof err.detail === "string" ? err.detail : res.statusText);
    }
    return res.status === 204 ? (undefined as T) : res.json();
  }

  documents() {
    return this.request<Document[]>("GET", "/api/documents");
  }

  createDocument(body: { storage_path: string; title: string; filename: string }) {
    return this.request<Document>("POST", "/api/documents", body);
  }

  deleteDocument(id: string) {
    return this.request<void>("DELETE", `/api/documents/${id}`);
  }

  documentUrl(id: string) {
    return this.request<{ url: string }>("GET", `/api/documents/${id}/url`);
  }

  chunks(id: string) {
    return this.request<Chunk[]>("GET", `/api/documents/${id}/chunks`);
  }

  shares(id: string) {
    return this.request<Share[]>("GET", `/api/documents/${id}/shares`);
  }

  share(id: string, email: string) {
    return this.request<void>("POST", `/api/documents/${id}/share`, { email });
  }

  unshare(id: string, userId: string) {
    return this.request<void>("DELETE", `/api/documents/${id}/share/${userId}`);
  }

  conversations() {
    return this.request<Conversation[]>("GET", "/api/conversations");
  }

  messages(id: string) {
    return this.request<Message[]>("GET", `/api/conversations/${id}/messages`);
  }

  deleteConversation(id: string) {
    return this.request<void>("DELETE", `/api/conversations/${id}`);
  }

  /**
   * Streams one answer. Yields token strings; resolves with the citations and conversation id
   * once the stream's `done` event arrives.
   */
  async *chat(
    question: string,
    conversationId: string | null,
    signal?: AbortSignal,
  ): AsyncGenerator<string, { citations: Citation[]; conversationId: string }> {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/chat`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ question, conversation_id: conversationId }),
      cache: "no-store",
      signal,
    });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, typeof err.detail === "string" ? err.detail : res.statusText);
    }

    let citations: Citation[] = [];
    let conversationId_ = conversationId ?? "";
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
            yield JSON.parse(payload);
            break;
          case "citations":
            citations = JSON.parse(payload);
            break;
          case "done": {
            const done = JSON.parse(payload);
            conversationId_ = done.conversation_id;
            break;
          }
          case "error":
            throw new ApiError(500, JSON.parse(payload).detail ?? "the answer failed");
        }
      }
    }
    return { citations, conversationId: conversationId_ };
  }
}
