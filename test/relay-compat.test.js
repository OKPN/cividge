import assert from "node:assert/strict";
import test from "node:test";
import { isStaticRelayHost, matchesSelectedRelayProbe } from "../relay-compat.js";

function probe(url, relayHost = "content-cache.pages.dev") {
  return { ok: true, url, headers: new Headers({ "content-type": "image/webp",
    "x-cividge-relay-host": relayHost }) };
}

test("selected Pages host must be the Worker-confirmed full relay host", () => {
  const selected = "https://content-cache.pages.dev";
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://relay.example/r/relay-c.pages.dev/404-character.webp", "relay-c.pages.dev")), false);
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://relay.example/r/content-cache/404-character.webp")), false);
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://relay.example/r/content-cache.pages.dev/404-character.webp")), true);
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://relay.example/r/content-cache.pages.dev/404-character.webp", "other.pages.dev")), false);
  assert.equal(matchesSelectedRelayProbe(selected,
    probe("https://content-cache.pages.dev/404-character.webp")), false);
});

test("static relay detection treats pages.dev, web.app, vercel.app, and netlify.app equivalently", () => {
  for (const host of ["relay-a.pages.dev", "relay-b.web.app", "relay-c.vercel.app", "relay-d.netlify.app"]) {
    assert.equal(isStaticRelayHost(host), true);
    assert.equal(isStaticRelayHost(`https://${host}`), true);
    assert.equal(matchesSelectedRelayProbe(`https://${host}`,
      probe(`https://relay.example/r/${host}/404-character.webp`, host)), true);
    assert.equal(matchesSelectedRelayProbe(`https://${host}`,
      probe(`https://relay.example/r/${host}/404-character.webp`, "other.example.com")), false);
  }
  assert.equal(isStaticRelayHost("https://kv.example.com"), false);
  assert.equal(isStaticRelayHost("kv.example.com"), false);
});
