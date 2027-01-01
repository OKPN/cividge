import assert from "node:assert/strict";
import test from "node:test";
import { classifyRelayProbe, matchesSelectedRelayProbe } from "../relay-compat.js";

function probe(url, relayHost = "content-cache.pages.dev", { omitHeader = false, contentType = "image/webp" } = {}) {
  const headers = new Headers({ "content-type": contentType });
  if (!omitHeader) headers.set("x-cividge-relay-host", relayHost);
  return { ok: true, url, headers };
}

test("selected host must match the Worker-confirmed full relay hostname or direct custom domain", () => {
  const selected = "https://content-cache.pages.dev";
  assert.deepEqual(classifyRelayProbe(selected,
    probe("https://relay.example/r/relay-c.pages.dev/404-character.webp", "relay-c.pages.dev")), { ok: false, mode: "none" });
  assert.deepEqual(classifyRelayProbe(selected,
    probe("https://relay.example/r/content-cache/404-character.webp")), { ok: false, mode: "none" });
  assert.deepEqual(classifyRelayProbe(selected,
    probe("https://relay.example/r/content-cache.pages.dev/404-character.webp")), { ok: true, mode: "static_relay" });
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://relay.example/r/content-cache.pages.dev/404-character.webp")), true);
  assert.deepEqual(classifyRelayProbe(selected,
    probe("https://relay.example/r/content-cache.pages.dev/404-character.webp", "other.pages.dev")), { ok: false, mode: "none" });
  assert.deepEqual(classifyRelayProbe(selected,
    probe("https://content-cache.pages.dev/404-character.webp", "content-cache.pages.dev", { omitHeader: true })), { ok: false, mode: "none" });
});

test("probe classifies any static relay host and direct Worker host purely from HTTP response facts", () => {
  for (const host of ["relay-a.pages.dev", "relay-b.web.app", "relay-c.vercel.app", "relay-d.netlify.app", "img.example.com"]) {
    assert.deepEqual(classifyRelayProbe(`https://${host}`,
      probe(`https://relay.example/r/${host}/404-character.webp`, host)), { ok: true, mode: "static_relay" });
    assert.deepEqual(classifyRelayProbe(`https://${host}`,
      probe(`https://relay.example/r/${host}/404-character.webp`, "other.example.com")), { ok: false, mode: "none" });
  }
  assert.deepEqual(classifyRelayProbe("https://kv.example.com",
    probe("https://kv.example.com/404-character.webp", "kv.example.com")), { ok: true, mode: "worker_direct" });
  assert.deepEqual(classifyRelayProbe("https://kv.example.com",
    probe("https://kv.example.com/404-character.webp", "kv.example.com", { omitHeader: true })), { ok: false, mode: "none" });
});
