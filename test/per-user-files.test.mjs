import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadTiviIdentity, loadTiviRules, userDir } from "../server/tivi.js";

/* Two accounts on one server: each reads only its own folder. Uses two
   throwaway account ids and removes their folders afterwards. */
test("each account gets its own TIVI profile and class times", async () => {
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  try {
    await fs.mkdir(userDir(a), { recursive: true });
    await fs.writeFile(path.join(userDir(a), "USER.md"), "Name: Test person A. Studies CUDA.");
    await fs.writeFile(path.join(userDir(a), "rules.local.json"), JSON.stringify({ classBlocks: { Mon: ["09:00-10:00"] } }));

    assert.match(await loadTiviIdentity(a), /Test person A/);
    assert.deepEqual((await loadTiviRules(a)).classBlocks, { Mon: ["09:00-10:00"] });

    const other = await loadTiviIdentity(b);
    assert.ok(!other.includes("Test person A"), "B never sees A's profile");
    assert.match(other, /No profile for this person yet/);
    assert.match(other, /===== SOUL\.md =====/, "TIVI's own files are still shared");
    assert.deepEqual(await loadTiviRules(b), { firstClass: {}, classBlocks: {} }, "B has no classes, not A's or the example's");
  } finally {
    await fs.rm(userDir(a), { recursive: true, force: true });
    await fs.rm(userDir(b), { recursive: true, force: true });
  }
});

test("an account id can't reach outside its folder", () => {
  assert.equal(path.basename(userDir("../../etc")), "etc");
  assert.ok(!userDir("../../etc").includes(".."));
  assert.equal(path.basename(userDir("")), "_none");
});
