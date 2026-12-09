/* ════════════════════════════════════════
   LOCAL JSON-FILE DATABASE
   Single file (server/data/db.json), atomic writes (write to a temp
   file then rename, so a crash mid-write can't corrupt it), and a
   simple promise-chained write queue so concurrent requests can't
   interleave and clobber each other.
════════════════════════════════════════ */
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// TIMELINE_DATA_DIR lets a host (or a test run) keep data somewhere else.
export const DATA_DIR = process.env.TIMELINE_DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const EMPTY_DB = { users: {}, sessions: {}, projects: {}, notes: {} };

let writeQueue = Promise.resolve();

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readDb() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === "ENOENT") return structuredClone(EMPTY_DB);
    throw e;
  }
}

/* On Windows, rename() over a file that another request is reading at
   that instant fails with EPERM/EACCES/EBUSY. The lock clears within
   milliseconds, so retry with a short backoff instead of failing (an
   unhandled failure here used to crash the whole server). */
const RETRYABLE = new Set(["EPERM", "EACCES", "EBUSY"]);
async function renameWithRetry(from, to, attempts = 10) {
  for (let i = 0; ; i++) {
    try { return await fs.rename(from, to); }
    catch (e) {
      if (!RETRYABLE.has(e.code) || i >= attempts - 1) throw e;
      await new Promise(r => setTimeout(r, 20 * (i + 1)));
    }
  }
}

async function writeDbAtomic(db) {
  await ensureDataDir();
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  try {
    await renameWithRetry(tmp, DB_FILE);
  } catch (e) {
    await fs.unlink(tmp).catch(() => {});
    throw e;
  }
}

/* Read-modify-write under the queue so two requests editing the DB
   at nearly the same time can't race each other's reads. */
function withDb(fn) {
  const result = writeQueue.then(async () => {
    const db = await readDb();
    const out = await fn(db);
    await writeDbAtomic(db);
    return out;
  });
  // Keep the queue alive even if this step throws, so later writes still run.
  writeQueue = result.catch(() => {});
  return result;
}

export { readDb, withDb };
