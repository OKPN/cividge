import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Cross-repo parity guards against the cividge-kv-worker sibling clone.
// The two repos each stand alone (BYOC), so shared policy is mirrored, not
// imported. Mirroring drifts silently — the F1 divergence (frontend
// INVARIANTS kept the pre-2026-11-27 rule after the worker copy was fixed)
// is the failure this file exists to catch. When the sibling clone is not
// present next to this repo, every check here skips.

const here = path.dirname(fileURLToPath(import.meta.url));
const workerRoot = path.resolve(here, "..", "..", "cividge-kv-worker");
const workerInvariantsPath = path.join(workerRoot, "INVARIANTS.md");
const workerMediaTypesPath = path.join(workerRoot, "media-types.js");
const hasSibling = existsSync(workerInvariantsPath) && existsSync(workerMediaTypesPath);
const skipReason = hasSibling ? false : "cividge-kv-worker sibling clone not found";

const frontendInvariants = readFileSync(path.resolve(here, "..", "INVARIANTS.md"), "utf-8");
const frontendCapacity = readFileSync(path.resolve(here, "..", "storage", "capacity-execution.js"), "utf-8");

// Invariant sections intentionally mirrored in both repos' INVARIANTS.md.
// A section id added to, renamed in, or removed from only one side fails
// this test until the other side (and this list) is updated deliberately.
const MIRRORED_INVARIANT_IDS = [
  "INV-BYOC-NO-DEVELOPER-PRIVILEGE",
  "INV-CACHE-DOES-NOT-BECOME-AUTHORITY",
  "INV-CLOSED-PRIMITIVES",
  "INV-DELIVERY-003",
  "INV-DELIVERY-SINGLE-LOOKUP",
  "INV-IPFS-DRIFT-IS-OBSERVATION",
  "INV-KUBO-001",
  "INV-KV-DISPOSABLE-PROJECTION",
  "INV-LOCAL-FIRST-UI",
  "INV-MANUAL-LAST-PLACEMENT-RELEASE",
  "INV-NO-IMPLICIT-HOST-EXCEPTIONS",
  "INV-NOT-FOUND-IS-AUTHORITATIVE",
  "INV-PASSWORD-GATE-CANNOT-BE-BYPASSED-BY-PRESENTATION",
  "INV-PEER-LINKS-EQUIVALENT",
  "INV-READ-IS-SIDE-EFFECT-FREE",
  "INV-SINGLE-CANONICAL-STATE",
  "INV-SINGLE-PLACEMENT-AUTHORITY",
];

function invariantIds(markdown) {
  return new Set([...markdown.matchAll(/\[(INV-[A-Z0-9-]+)\]/g)].map((m) => m[1]));
}

function invariantSection(markdown, id) {
  const start = markdown.indexOf(`[${id}]`);
  assert.notEqual(start, -1, `${id} missing`);
  const rest = markdown.slice(start);
  const next = rest.indexOf("\n### ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("mirrored INVARIANTS section ids match the pinned set on both sides", { skip: skipReason }, () => {
  const workerInvariants = readFileSync(workerInvariantsPath, "utf-8");
  const frontIds = invariantIds(frontendInvariants);
  const workerIds = invariantIds(workerInvariants);
  const shared = [...frontIds].filter((id) => workerIds.has(id)).sort();
  assert.deepEqual(shared, [...MIRRORED_INVARIANT_IDS].sort());
});

test("FIFO link-retirement policy names kuboSkipMediaPin on both sides", { skip: skipReason }, () => {
  const workerInvariants = readFileSync(workerInvariantsPath, "utf-8");
  assert.match(invariantSection(frontendInvariants, "INV-MANUAL-LAST-PLACEMENT-RELEASE"), /kuboSkipMediaPin/);
  assert.match(invariantSection(workerInvariants, "INV-MANUAL-LAST-PLACEMENT-RELEASE"), /kuboSkipMediaPin/);
});

test("frontend STREAM_MEDIA set equals the worker STREAM_MEDIA set", { skip: skipReason }, () => {
  const frontMatch = frontendCapacity.match(/STREAM_MEDIA_EXT_RE = \/\\\.\(([^)]+)\)\$\/i/);
  assert.ok(frontMatch, "STREAM_MEDIA_EXT_RE literal not found in storage/capacity-execution.js");
  const frontSet = new Set(frontMatch[1].split("|"));

  const workerMedia = readFileSync(workerMediaTypesPath, "utf-8");
  const workerSet = new Set();
  for (const name of ["VIDEO_EXTS", "AUDIO_EXTS"]) {
    const m = workerMedia.match(new RegExp(`${name} = \\[([^\\]]+)\\]`));
    assert.ok(m, `${name} not found in worker media-types.js`);
    for (const item of m[1].matchAll(/"([a-z0-9]+)"/g)) workerSet.add(item[1]);
  }
  assert.deepEqual([...frontSet].sort(), [...workerSet].sort());
});
