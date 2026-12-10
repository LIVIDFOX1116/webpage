#!/usr/bin/env node
/* ════════════════════════════════════════
   Create a device token for the iPhone "TIVI Reminders Sync" Shortcut,
   so the phone never stores the account password.

   Usage:  npm run phone-token -- you@example.com
   Prints the new token once. It works like a normal sign-in session
   (Authorization: Bearer <token>). To revoke it, delete its entry
   (marked device: "phone") from "sessions" in server/data/db.json.
════════════════════════════════════════ */
import { withDb } from "../server/db.js";
import { newToken } from "../server/auth.js";

const email = (process.argv[2] || "").trim().toLowerCase();
if (!email) {
  console.error("Usage: npm run phone-token -- <email>");
  process.exit(1);
}

const result = await withDb(async (db) => {
  const user = Object.values(db.users || {}).find(u => (u.email || "").toLowerCase() === email);
  if (!user) return { error: `No TIMELINE account with email ${email}.` };
  const token = newToken();
  db.sessions = db.sessions || {};
  db.sessions[token] = { userId: user.id, createdAt: Date.now(), device: "phone" };
  return { token };
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
console.log("Phone token (shown once; paste it into the Shortcut's first Text action):\n");
console.log(result.token);
