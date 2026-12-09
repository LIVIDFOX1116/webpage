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
const DATA_DIR = path.join(__dirname, "data");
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

async function writeDbAtomic(db) {
  await ensureDataDir();
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, DB_FILE);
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
