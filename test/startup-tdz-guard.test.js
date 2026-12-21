import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appSource = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const lines = appSource.split(/\r?\n/);

// Extract all top-level `const { a, b } = ...` destructured names AND `let/const fooApi = ...` bindings.
function findTopLevelDeferredBindings() {
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    const destruct = lines[i].match(/^const\s+\{([^}]+)\}\s*=/);
    if (destruct) {
      const names = destruct[1]
        .split(",")
        .map((part) => part.trim().split(":")[0].trim())
        .filter((name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name));
      for (const name of names) entries.push({ name, line: i + 1 });
      continue;
    }
    const apiVar = lines[i].match(/^(?:let|const)\s+([A-Za-z_$][A-Za-z0-9_$]*Api)\s*=/);
    if (apiVar) {
      entries.push({ name: apiVar[1], line: i + 1 });
    }
  }
  return entries;
}

// Find all top-level startup function calls (e.g. `loadSettings();`) and their lines.
function findStartupCallLine(name) {
  const re = new RegExp(`^${name}\\(`);
  const idx = lines.findIndex((line) => re.test(line));
  return idx === -1 ? -1 : idx + 1;
}

// Collect the body of a top-level function declaration in app.js (cached).
const functionBodyCache = new Map();
function getFunctionBody(name) {
  if (functionBodyCache.has(name)) return functionBodyCache.get(name);
  const start = lines.findIndex((line) => new RegExp(`^(?:async\\s+)?function\\s+${name}\\(`).test(line));
  if (start === -1) {
    functionBodyCache.set(name, "");
    return "";
  }
  let depth = 0;
  let started = false;
  const out = [];
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    out.push(line);
    for (const ch of line) {
      if (ch === "{") { depth += 1; started = true; }
      else if (ch === "}") { depth -= 1; }
    }
    if (started && depth === 0) break;
  }
  const body = out.join("\n");
  functionBodyCache.set(name, body);
  return body;
}

test("startup calls do not invoke top-level destructured consts declared later (no TDZ crash)", () => {
  const startupCalls = [
    "checkAndApplyHashSync",
    "loadSettings",
    "setAppLanguage",
    "updateR2Status",
    "fetchAndRenderR2Files",
    "fetchAndRenderCivitaiGallery",
  ];
  const destructured = findTopLevelDeferredBindings();
  const violations = [];

  for (const callName of startupCalls) {
    const callLine = findStartupCallLine(callName);
    assert.ok(callLine > 0, `expected top-level startup call ${callName}() in app.js`);

    // BFS through functions called by this startup function (defined in app.js).
    const visited = new Set([callName]);
    const queue = [callName];
    while (queue.length > 0) {
      const fn = queue.shift();
      const body = getFunctionBody(fn);
      if (!body) continue;

      for (const entry of destructured) {
        if (entry.line <= callLine) continue;
        const refRe = new RegExp(`\\b${entry.name}\\b`);
        if (refRe.test(body)) {
          violations.push(
            `${callName}() (line ${callLine}) -> ${fn}() references ${entry.name} declared later at line ${entry.line}`,
          );
        }
      }

      const calleeRe = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
      let match;
      while ((match = calleeRe.exec(body)) !== null) {
        const callee = match[1];
        if (!visited.has(callee) && getFunctionBody(callee)) {
          visited.add(callee);
          queue.push(callee);
        }
      }
    }
  }

  assert.deepEqual(violations, [], `TDZ startup risk detected:\n${violations.join("\n")}`);
});

test("app.js preserves hoisted wrappers for extracted domain and URL palette APIs", () => {
  assert.match(appSource, /^function updateDomainCompatBadgeUi\(/m);
  assert.match(appSource, /^function getPublicUrl\(/m);
  assert.match(appSource, /^function renderUrlPalette\(/m);
  assert.match(appSource, /^function insertUrlToComposer\(/m);
  assert.ok(
    appSource.indexOf("function updateDomainCompatBadgeUi(") < appSource.indexOf("\nloadSettings();"),
    "updateDomainCompatBadgeUi wrapper must appear before startup loadSettings()",
  );
});
