// Convex delivers a thrown ConvexError as `error.data` (verbatim) and wraps its
// `message` in a dump with the function path, request id and a server stack.
// Toasts and inline errors should show the former.

/** The message a Convex function meant for the user, without the wrapper. */
export function errorMessage(err: unknown, fallback: string): string {
  if (typeof err === "object" && err !== null && "data" in err) {
    const { data } = err as { data?: unknown };
    if (typeof data === "string" && data.length > 0) return data;
  }
  if (err instanceof Error && err.message.length > 0 && !err.message.startsWith("[CONVEX ")) {
    return err.message;
  }
  return fallback;
}
