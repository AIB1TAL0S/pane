// One place that answers "may this user touch this document?".
//
// Convex has no row-level security, so every function that reads or writes a
// document's rows calls `requireAccess` or `requireOwner` first.

import { authComponent } from "./auth";
import { ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx, MutationCtx } from "./_generated/server";

// Actions and http actions have no `ctx.db`, and `ctx.auth` does not carry into the
// functions they call. One that needs the caller reads the user in its own ctx
// (`authComponent.safeGetAuthUser(ctx)`), then resolves the profile with
// `internal.users.profileByUserId` and passes the id down.
export type AccessCtx = QueryCtx | MutationCtx;
export type Role = "owner" | "viewer";

/**
 * The caller's profile row (`users`), or throws when signed out. Use for every
 * user-facing function. The row is created by Better Auth's user-create hook at
 * sign-up (auth.ts), so it exists before any app call.
 */
export async function requireUser(ctx: AccessCtx): Promise<Id<"users">> {
  const authUser = await authComponent.safeGetAuthUser(ctx);
  if (authUser === undefined) throw new ConvexError("Not signed in");
  const profile = await ctx.db
    .query("users")
    .withIndex("by_user", (q) => q.eq("userId", authUser._id))
    .first();
  if (profile === null) throw new ConvexError("Profile missing; sign out and in again");
  return profile._id;
}

/** Role of `userId` on `documentId`; null when the user has no access. */
export async function roleOn(
  ctx: AccessCtx,
  userId: Id<"users">,
  documentId: Id<"documents">,
): Promise<Role | null> {
  const doc = await ctx.db.get(documentId);
  if (doc === null) return null;
  if (doc.ownerId === userId) return "owner";
  const grant = await ctx.db
    .query("documentAccess")
    .withIndex("by_user", (q) => q.eq("userId", userId).eq("documentId", documentId))
    .first();
  return grant === null ? null : "viewer";
}

/** Throws unless the user is signed in and can read `documentId`. */
export async function requireAccess(
  ctx: AccessCtx,
  documentId: Id<"documents">,
): Promise<{ userId: Id<"users">; role: Role }> {
  const userId = await requireUser(ctx);
  const role = await roleOn(ctx, userId, documentId);
  if (role === null) throw new ConvexError("Not found");
  return { userId, role };
}

/** Throws unless the user owns `documentId`. */
export async function requireOwner(
  ctx: AccessCtx,
  documentId: Id<"documents">,
): Promise<Id<"users">> {
  const { userId, role } = await requireAccess(ctx, documentId);
  if (role !== "owner") throw new ConvexError("Forbidden: not the owner");
  return userId;
}
