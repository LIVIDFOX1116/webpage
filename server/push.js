/* ════════════════════════════════════════
   WEB PUSH — phone and desktop notifications with TIMELINE closed.
   No dependencies: VAPID signing (RFC 8292) and payload encryption
   (RFC 8291, aes128gcm) use Node's crypto.
   - The VAPID key pair is made once and kept in the data folder
     (server/data/vapid.json, gitignored like the rest of the data).
   - Subscriptions are only sent to the browser vendors' push services,
     so a stored subscription can't make the server call anywhere else.
════════════════════════════════════════ */
import crypto from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./db.js";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const fromB64u = (s) => Buffer.from(String(s), "base64url");

/* ─── VAPID keys ─── */
let keys = null;
export async function vapidKeys() {
  if (keys) return keys;
  const file = path.join(DATA_DIR, "vapid.json");
  let stored;
  try {
    stored = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    stored = { jwk: privateKey.export({ format: "jwk" }) };
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(file, JSON.stringify(stored), { mode: 0o600 });
  }
  const { x, y } = stored.jwk;
  keys = { jwk: stored.jwk, publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(x), fromB64u(y)])) };
  return keys;
}

/* ─── Which push services a subscription may point at ─── */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function validSubscription(sub) {
  if (!sub || typeof sub !== "object" || typeof sub.endpoint !== "string") return false;
  let u; try { u = new URL(sub.endpoint); } catch { return false; }
  if (u.protocol !== "https:" || !PUSH_HOSTS.some((re) => re.test(u.hostname))) return false;
  const k = sub.keys || {};
  try { return fromB64u(k.p256dh).length === 65 && fromB64u(k.auth).length === 16; } catch { return false; }
}

/* ─── VAPID JWT (ES256) ─── */
export function vapidAuth(endpoint, { jwk, publicKey }, contact = process.env.TIMELINE_PUSH_CONTACT || "mailto:timeline@example.com") {
  const aud = new URL(endpoint).origin;
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact }));
  const key = crypto.createPrivateKey({ key: jwk, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

/* ─── Payload encryption (RFC 8291 / RFC 8188, one record) ─── */
export function encrypt(payload, { p256dh, auth }, { salt = crypto.randomBytes(16) } = {}) {
  const uaPublic = fromB64u(p256dh), authSecret = fromB64u(auth);
  const local = crypto.createECDH("prime256v1");
  local.generateKeys();
  const asPublic = local.getPublicKey();
  const shared = local.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Send one notification. Resolves to { ok, gone } — gone means the
    subscription has expired and should be forgotten. */
export async function sendPush(sub, data, { ttl = 6 * 3600, urgency = "high" } = {}) {
  const k = await vapidKeys();
  const body = encrypt(JSON.stringify(data), sub.keys);
  try {
    const res = await fetch(sub.endpoint, {
      method: "POST", body,
      headers: { Authorization: vapidAuth(sub.endpoint, k), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: urgency },
    });
    return { ok: res.ok, gone: res.status === 404 || res.status === 410, status: res.status };
  } catch (e) {
    return { ok: false, gone: false, status: 0, error: e.message };
  }
}
