// The app's HTTP surface: Better Auth's routes (sign-in, session, OAuth callback,
// JWKS) and streaming chat over server-sent events.

import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { httpRouter } from "convex/server";
import type { Id } from "./_generated/dataModel";
import { env } from "./_generated/server";
import { chatStream, parseCitations } from "./lib/ai";
import { decrypt } from "./lib/crypto";
import { json, sse } from "./lib/http";
import { createConversationFor, history, setTitle, storeTurn, titleFrom, toCitations, toMessages } from "./chat";
import { authComponent, createAuth } from "./auth";

const http = httpRouter();

// Better Auth serves `/api/auth/*` here. `trustedOrigins` is the web app, so
// the browser's cross-origin calls to the deployment are accepted.
authComponent.registerRoutesLazy(http, createAuth, {
  cors: true,
  trustedOrigins: [env.SITE_URL],
});

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": env.SITE_URL,
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// CORS preflight from the Vercel-hosted web app.
http.route({
  path: "/chat/stream",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { status: 204, headers: CORS_HEADERS })),
});

http.route({
  path: "/chat/stream",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // The browser sends the Convex access token (minted by Better Auth's convex
    // plugin, verified by the deployment against the component's JWKS) as
    // `Authorization: Bearer <token>`. The component resolves it to the user.
    const authUser = await authComponent.safeGetAuthUser(ctx);
    if (authUser === undefined) return json({ error: "Not authenticated" }, 401);
    const userId = await ctx.runQuery(internal.users.profileByUserId, { userId: authUser._id });
    if (userId === null) return json({ error: "Profile missing; sign out and in again" }, 401);

    let body: { question?: unknown; conversationId?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (question.length === 0) return json({ error: "question is required" }, 400);
    const conversationId =
      typeof body.conversationId === "string" ? (body.conversationId as Id<"conversations">) : undefined;

    // The user's own AI key is decrypted here, for this one request, and never
    // leaves the server. Checked before the stream starts so a missing key is
    // a clean 400, not a mid-stream failure.
    const settings = await ctx.runQuery(internal.chat.userSettings, { userId });
    if (settings === null) return json({ error: "Not authenticated" }, 401);
    if (settings.encryptedApiKey === undefined || settings.aiBaseUrl === undefined) {
      return json({ error: "No AI key saved. Add one in Settings." }, 400);
    }
    const apiKey = await decrypt(settings.encryptedApiKey, process.env.KEY_ENCRYPTION_SECRET!);
    const { aiBaseUrl: baseUrl, aiChatModel: model } = settings;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        const send = (kind: string, data: unknown) => controller.enqueue(encoder.encode(sse(kind, data)));
        try {
          const cid =
            conversationId ?? (await ctx.runMutation(internal.chat.createConversationFor, { ownerId: userId }));
          await ctx.runMutation(internal.chat.setTitle, {
            conversationId: cid,
            title: titleFrom(question),
          });
          const [turns, hits] = await Promise.all([
            ctx.runQuery(internal.chat.history, { conversationId: cid }),
            ctx.runAction(internal.search.hybridSearch, { userId, question }),
          ]);
          const citations = toCitations(hits);
          send("citations", citations);

          let text = "";
          for await (const { delta } of chatStream({
            baseUrl,
            apiKey,
            model: model ?? "gpt-4o-mini",
            messages: toMessages(turns, question, hits),
          })) {
            if (delta) {
              text += delta;
              send("token", delta);
            }
          }
          await ctx.runMutation(internal.chat.storeTurn, {
            conversationId: cid,
            question,
            answer: text,
            cited: parseCitations(text),
            citations,
            documentIds: [...new Set(hits.map((h) => h.documentId))],
          });
          send("done", { conversationId: cid });
        } catch (e) {
          send("error", e instanceof Error ? e.message : "the model could not answer");
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...CORS_HEADERS,
      },
    });
  }),
});

export default http;
