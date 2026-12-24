import test from "node:test";
import assert from "node:assert/strict";
import { readReferenceLibrary } from "../server.mjs";

test("reference library exposes complete notes and actions when installed, or degrades cleanly when absent", async () => {
  const library = await readReferenceLibrary();
  if (!library.available) {
    assert.deepEqual(library, { available: false, totalActions: 0, skeletons: [] });
    return;
  }
  assert.equal(library.available, true);
  // The optional library is pulled from its upstream repository, so new actions
  // may be added there. Keep minimum counts: an upstream update may grow the
  // library, but must not silently lose any existing action or skeleton.
  const notes = Object.fromEntries(library.skeletons.map((skeleton) => [skeleton.id, skeleton.referenceNote]));
  const expectedNotes = {
    "64px_chibi_2h": "参考:64px 二头身Q版奔跑动作",
    "64px_3h": "参考:64px 三头身综合动作·战斗/跳跃/骑乘",
    "256px_hd_chibi": "参考:256px 高清Q版枪战与移动·手枪/步行/奔跑",
    "64px_6h_f": "参考:64px 六头身女性步行/奔跑",
    "64px_chibi_f": "参考:64px Q版女性步行/奔跑",
    "64px_chibi_mini": "参考:64px 超迷你素体步行/奔跑",
    "256px_hd_chibi_f": "参考:256px 高清Q版女性步行/奔跑",
    "256px_hd_7h_f": "参考:256px 高清七头身女性步行/奔跑"
  };
  for (const [id, note] of Object.entries(expectedNotes)) assert.equal(notes[id], note);
  const counts = Object.fromEntries(library.skeletons.map((skeleton) => [skeleton.id, skeleton.actions.length]));
  const minimumCounts = {
    "64px_chibi_2h": 8,
    "64px_3h": 101,
    "256px_hd_chibi": 7,
    "64px_6h_f": 6,
    "64px_chibi_f": 6,
    "64px_chibi_mini": 6,
    "256px_hd_chibi_f": 6,
    "256px_hd_7h_f": 6
  };
  for (const [id, count] of Object.entries(minimumCounts)) assert.ok(counts[id] >= count, `${id} should have at least ${count} actions`);
  assert.equal(library.totalActions, Object.values(counts).reduce((sum, count) => sum + count, 0));
  assert.ok(library.totalActions >= 146);
  assert.equal(library.skeletons.every((skeleton) => skeleton.label && skeleton.referenceNote.startsWith("参考:")), true);
  const pistolSweep = library.skeletons.find((item) => item.id === "256px_hd_chibi").actions.find((action) => action.key === "gun_sweep");
  assert.ok(pistolSweep, "the HD chibi pistol action must remain available");
});
