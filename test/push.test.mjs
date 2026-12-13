import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

process.env.TIMELINE_DATA_DIR = path.join(os.tmpdir(), `tl-push-${process.pid}`);
const { encrypt, vapidAuth, vapidKeys, validSubscription } = await import("../server/push.js");
const { plan, localDay } = await import("../server/notify.js");

const b64u = (b) => Buffer.from(b).toString("base64url");

/* The browser's side of RFC 8291: decrypt what the server sent. */
function browserDecrypt(body, ua, authSecret) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, "last-record delimiter");
  return plain.subarray(0, plain.length - 1).toString();
}

test("push payload decrypts on the browser side (RFC 8291)", () => {
  const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const msg = JSON.stringify({ title: "Reminder", body: "Submit the lab report ✓" });
  const body = encrypt(msg, { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) });
  assert.equal(body.readUInt32BE(16), 4096, "record size");
  assert.equal(browserDecrypt(body, ua, auth), msg);
});

test("VAPID header is a valid ES256 JWT for the push service's origin", async () => {
  const k = await vapidKeys();
  const h = vapidAuth("https://fcm.googleapis.com/fcm/send/abc", k, "mailto:test@example.com");
  const [, jwt, key] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(key, k.publicKey);
  const [hd, cl, sig] = jwt.split(".");
  const claims = JSON.parse(Buffer.from(cl, "base64url"));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.ok(claims.exp > Date.now() / 1000);
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: k.jwk.x, y: k.jwk.y }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${hd}.${cl}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  assert.equal(Buffer.from(k.publicKey, "base64url").length, 65);
});

test("subscriptions may only point at real push services", () => {
  const keys = { p256dh: b64u(Buffer.alloc(65, 4)), auth: b64u(Buffer.alloc(16, 1)) };
  assert.ok(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys }));
  assert.ok(validSubscription({ endpoint: "https://web.push.apple.com/abc", keys }));
  assert.ok(!validSubscription({ endpoint: "https://evil.example.com/x", keys }));
  assert.ok(!validSubscription({ endpoint: "http://fcm.googleapis.com/x", keys }));
  assert.ok(!validSubscription({ endpoint: "https://169.254.169.254/latest", keys }));
  assert.ok(!validSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "short", auth: keys.auth } }));
});

test("notifier: due reminders once, morning summary once a day", () => {
  const now = new Date(2026, 11, 14, 8, 5);
  const day = localDay(now);
  const db = {
    users: { u: { prefs: {} } },
    reminders: { u: [
      { id: "r1", text: "Call the lab", at: now.getTime() - 60000 },
      { id: "r2", text: "Later", at: now.getTime() + 3600000 },
      { id: "r3", text: "Already sent", at: now.getTime() - 60000, pushed: true },
      { id: "r4", text: "Too old", at: now.getTime() - 7 * 3600000 },
    ] },
    workItems: { u: [{ title: "Essay", deadline: day, done: false }, { title: "Old form", deadline: "2026-12-01", done: false }, { title: "Done", deadline: day, done: true }] },
    projects: { u: [{ phases: [{ tasks: [{ title: "Quiz prep", due: day, done: false }] }] }] },
  };
  const jobs = plan(db, "u", now);
  assert.deepEqual(jobs.filter((j) => j.kind === "reminder").map((j) => j.id), ["r1"]);
  const digest = jobs.find((j) => j.kind === "digest");
  assert.equal(digest.day, day);
  assert.equal(digest.data.body, "2 due today (Essay, Quiz prep), 1 overdue.");

  db.pushState = { u: { digest: day } };
  db.reminders.u[0].pushed = true;
  assert.deepEqual(plan(db, "u", now), [], "nothing twice");

  db.pushState = {};
  db.users.u.prefs.notify = { reminders: false, digest: "09:00" };
  db.reminders.u[0].pushed = false;
  assert.deepEqual(plan(db, "u", now), [], "reminders off, and before the chosen summary time");
});
