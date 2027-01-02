// Small helpers for the HTTP action (`http.ts`): JSON responses, SSE frames, bearer tokens.

export function json(data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** One server-sent-event frame: `event: x\ndata: ...\n\n`. */
export function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The bearer token of a request, or null. */
export function readBearer(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match === null ? null : match[1];
}
