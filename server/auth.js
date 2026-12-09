/* ════════════════════════════════════════
   LOCAL AUTH HELPERS
   Password hashing (scrypt, built into Node -- no native deps) and
   opaque session tokens. This is a single-user personal tool running
   on your own machine, not a multi-tenant cloud service -- the goal
   here is "don't store plaintext passwords," not a hardened auth
   system.
════════════════════════════════════════ */
import crypto from "crypto";

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, salt, hash) {
  const check = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(check, "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function newToken() {
  return crypto.randomBytes(32).toString("hex");
}

function newId() {
  return crypto.randomUUID();
}

export { hashPassword, verifyPassword, newToken, newId };
