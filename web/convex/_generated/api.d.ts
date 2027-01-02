/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as auth from "../auth.js";
import type * as chat from "../chat.js";
import type * as conversations from "../conversations.js";
import type * as documents from "../documents.js";
import type * as http from "../http.js";
import type * as ingest from "../ingest.js";
import type * as ingestStore from "../ingestStore.js";
import type * as lib_ai from "../lib/ai.js";
import type * as lib_chunking from "../lib/chunking.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_pdf from "../lib/pdf.js";
import type * as lib_rrf from "../lib/rrf.js";
import type * as search from "../search.js";
import type * as settings from "../settings.js";
import type * as settingsNode from "../settingsNode.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  auth: typeof auth;
  chat: typeof chat;
  conversations: typeof conversations;
  documents: typeof documents;
  http: typeof http;
  ingest: typeof ingest;
  ingestStore: typeof ingestStore;
  "lib/ai": typeof lib_ai;
  "lib/chunking": typeof lib_chunking;
  "lib/crypto": typeof lib_crypto;
  "lib/http": typeof lib_http;
  "lib/pdf": typeof lib_pdf;
  "lib/rrf": typeof lib_rrf;
  search: typeof search;
  settings: typeof settings;
  settingsNode: typeof settingsNode;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
};
