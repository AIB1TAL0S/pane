// AES-GCM encryption for a user's own AI key, stored in `users.encryptedApiKey`.
//
// Runs only inside `use node` actions. Uses `globalThis.crypto` (WebCrypto) so the
// module stays importable from Convex's runtime without the `crypto` node module.
//
// Token format: `v1:<iv>:<ct>`, iv and ct base64. The key is derived from the
// secret with PBKDF2 (100k iterations); the salt is sha256(secret) hex, so the
// same secret always yields the same key and only the random IV varies.

const ITERATIONS = 100_000;
const KEY_BITS = 256;
const IV_BYTES = 12;

async function deriveKey(secret: string): Promise<CryptoKey> {
  const salt = await sha256Hex(secret);
  const material = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: KEY_BITS },
    false,
    ["encrypt", "decrypt"],
  );
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function encrypt(plain: string, secret: string): Promise<string> {
  const key = await deriveKey(secret);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
  return `v1:${btoa(String.fromCharCode(...iv))}:${btoa(String.fromCharCode(...new Uint8Array(ct)))}`;
}

/** Inverse of `encrypt`. Throws on a wrong secret or a tampered token. */
export async function decrypt(token: string, secret: string): Promise<string> {
  const [version, ivB64, ctB64, ...rest] = token.split(":");
  if (version !== "v1" || ivB64 === undefined || ctB64 === undefined || rest.length > 0) {
    throw new Error("Malformed encrypted key");
  }
  const key = await deriveKey(secret);
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: Uint8Array.from(atob(ivB64), (c) => c.charCodeAt(0)) },
    key,
    Uint8Array.from(atob(ctB64), (c) => c.charCodeAt(0)),
  );
  return new TextDecoder().decode(plain);
}
