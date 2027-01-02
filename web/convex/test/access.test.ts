import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAccess, requireOwner, requireUser, roleOn } from "../access";

// `authComponent.safeGetAuthUser` is the only thing access.ts reads from auth;
// swap it for a setter. vi.mock is hoisted above the static import, so access.ts
// sees the mock.
let currentAuthUser: { _id: string } | undefined;
vi.mock("../auth", () => ({
  authComponent: { safeGetAuthUser: async () => currentAuthUser },
}));

type Row = Record<string, unknown> & { _id: string };
type Table = Map<string, Row>;
type EqBuilder = { eq: (field: string, value: unknown) => EqBuilder };

/** Just the surface access.ts touches: `db.get` and `query().withIndex().first()`. */
function mockDb(tables: Record<string, Table>) {
  return {
    get: async (id: string) => tables.users.get(id) ?? tables.documents.get(id) ?? null,
    query: (name: string) => ({
      withIndex: (_index: string, range: (q: EqBuilder) => unknown) => {
        const eqs: [string, unknown][] = [];
        // Convex's range builder returns itself, so `q.eq(a).eq(b)` chains.
        const q: EqBuilder = { eq: (field: string, value: unknown) => (eqs.push([field, value]), q) };
        range(q);
        const first = async () =>
          [...(tables[name]?.values() ?? [])].find((row) => eqs.every(([f, v]) => row[f] === v)) ?? null;
        return { first };
      },
    }),
  };
}

// Profile rows (`users`) are keyed by the Better Auth user id (`userId`).
const OWNER = "users:1";
const VIEWER = "users:2";
const STRANGER = "users:3";
const DOC = "documents:d1";

let tables: Record<string, Table>;
const ctx = () => ({ db: mockDb(tables) }) as never;

beforeEach(() => {
  currentAuthUser = undefined;
  tables = {
    users: new Map([
      [OWNER, { _id: OWNER, userId: "ba:1" }],
      [VIEWER, { _id: VIEWER, userId: "ba:2" }],
      [STRANGER, { _id: STRANGER, userId: "ba:3" }],
    ]),
    documents: new Map([[DOC, { _id: DOC, ownerId: OWNER }]]),
    documentAccess: new Map([["documentAccess:g1", { _id: "documentAccess:g1", documentId: DOC, userId: VIEWER, role: "viewer" }]]),
  };
});

describe("requireUser", () => {
  it("resolves the profile row for the signed-in Better Auth user", async () => {
    currentAuthUser = { _id: "ba:1" };
    expect(await requireUser(ctx())).toBe(OWNER);
  });

  it("throws when signed out", async () => {
    await expect(requireUser(ctx())).rejects.toThrow("Not signed in");
  });

  it("throws when the auth user has no profile row (hook never ran)", async () => {
    currentAuthUser = { _id: "ba:unknown" };
    await expect(requireUser(ctx())).rejects.toThrow("Profile missing");
  });
});

describe("requireAccess", () => {
  it("returns owner for the owner", async () => {
    currentAuthUser = { _id: "ba:1" };
    expect(await requireAccess(ctx(), DOC as never)).toEqual({ userId: OWNER, role: "owner" });
  });

  it("returns viewer for a grant holder", async () => {
    currentAuthUser = { _id: "ba:2" };
    expect(await requireAccess(ctx(), DOC as never)).toEqual({ userId: VIEWER, role: "viewer" });
  });

  it("throws for a stranger", async () => {
    currentAuthUser = { _id: "ba:3" };
    await expect(requireAccess(ctx(), DOC as never)).rejects.toThrow("Not found");
  });

  it("throws for a missing document", async () => {
    currentAuthUser = { _id: "ba:1" };
    await expect(requireAccess(ctx(), "documents:nope" as never)).rejects.toThrow("Not found");
  });

  it("throws when signed out", async () => {
    await expect(requireAccess(ctx(), DOC as never)).rejects.toThrow("Not signed in");
  });
});

describe("requireOwner", () => {
  it("returns the owner's id", async () => {
    currentAuthUser = { _id: "ba:1" };
    expect(await requireOwner(ctx(), DOC as never)).toBe(OWNER);
  });

  it("throws for a viewer", async () => {
    currentAuthUser = { _id: "ba:2" };
    await expect(requireOwner(ctx(), DOC as never)).rejects.toThrow("Forbidden");
  });
});

describe("roleOn", () => {
  it("is null for a stranger", async () => {
    currentAuthUser = { _id: "ba:3" };
    expect(await roleOn(ctx(), STRANGER as never, DOC as never)).toBeNull();
  });
});
