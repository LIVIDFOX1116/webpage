/* ════════════════════════════════════════
   PER-USER AI KEY ENCRYPTION
   Users link their own AI provider by pasting an API key in Settings.
   Keys are stored in db.json encrypted with AES-256-GCM, never returned
   to the browser (only a "…last4" hint), and decrypted only in memory
   right before calling the provider.

   The encryption secret comes from TIVI_SECRET (set this when you host
   TIMELINE) or, for a local install, a random key generated once into
   server/data/secret.key (gitignored with the rest of server/data/).
════════════════════════════════════════ */
import crypto from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./db.js";

const SECRET_FILE = path.join(DATA_DIR, "secret.key");

let cachedKey = null;
async function getKey() {
  if (cachedKey) return cachedKey;
  let secret = process.env.TIVI_SECRET;
  if (!secret) {
    try {
      secret = (await fs.readFile(SECRET_FILE, "utf8")).trim();
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      secret = crypto.randomBytes(32).toString("hex");
      await fs.mkdir(path.dirname(SECRET_FILE), { recursive: true });
      await fs.writeFile(SECRET_FILE, secret, { encoding: "utf8", mode: 0o600 });
    }
  }
  // Derive a fixed-length 256-bit key from whatever secret string was given.
  cachedKey = crypto.createHash("sha256").update(secret).digest();
  return cachedKey;
}

/** Encrypt → "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export async function encryptSecret(plain) {
  const key = await getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv, tag, ct].map(p => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

/** Decrypt a value from encryptSecret; returns null if it can't be read
 *  (e.g. TIVI_SECRET changed), so the user is simply asked to re-link. */
export async function decryptSecret(blob) {
  if (!blob || typeof blob !== "string") return null;
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !ct) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", await getKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function keyHint(plain) {
  return plain ? `…${plain.slice(-4)}` : null;
}
