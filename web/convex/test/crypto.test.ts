import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../lib/crypto";

const secret = "k" + "e".repeat(31); // 32 chars

describe("crypto", () => {
  it("round-trips plaintext", async () => {
    const token = await encrypt("sk-proj-abc123", secret);
    expect(token.startsWith("v1:")).toBe(true);
    expect(token.split(":")).toHaveLength(3);
    expect(await decrypt(token, secret)).toBe("sk-proj-abc123");
  });

  it("produces a fresh IV every time", async () => {
    const [a, b] = await Promise.all([encrypt("same", secret), encrypt("same", secret)]);
    expect(a).not.toBe(b);
  });

  it("fails with the wrong secret", async () => {
    const token = await encrypt("sk-proj-abc123", secret);
    await expect(decrypt(token, "other".repeat(5))).rejects.toThrow();
  });

  it("fails when tampered", async () => {
    const token = await encrypt("sk-proj-abc123", secret);
    const [v1, iv, ct] = token.split(":");
    const flipped = atob(ct)
      .split("")
      .map((c, i) => (i === 0 ? String.fromCharCode(c.charCodeAt(0) ^ 1) : c))
      .join("");
    const tampered = `${v1}:${iv}:${btoa(flipped)}`;
    await expect(decrypt(tampered, secret)).rejects.toThrow();
  });

  it("rejects malformed tokens", async () => {
    await expect(decrypt("v2:a:b", secret)).rejects.toThrow("Malformed");
    await expect(decrypt("v1:a:b:c", secret)).rejects.toThrow("Malformed");
    await expect(decrypt("nope", secret)).rejects.toThrow("Malformed");
  });
});
