import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appSource = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const lines = appSource.split(/\r?\n/);

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

// Collect ALL top-level `const` and `let` bindings and their 1-based declaration line.
function findTopLevelBindings() {
  const bindings = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const destruct = line.match(/^(?:const|let)\s+\{([^}]+)\}\s*=/);
    if (destruct) {
      for (const part of destruct[1].split(",")) {
        const target = part.includes(":") ? part.split(":")[1].trim() : part.trim();
        const clean = target.split("=")[0].trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(clean)) {
          bindings.set(clean, i + 1);
        }
      }
      continue;
    }
    const plain = line.match(/^(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (plain) {
      bindings.set(plain[1], i + 1);
    }
  }
  return bindings;
}

// Collect ALL top-level function declarations with range, body, and local variable names.
function findTopLevelFunctions() {
  const funcs = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/);
    if (!match) continue;
    const name = match[1];
    let depth = 0;
    let started = false;
    let end = i;
    for (let j = i; j < lines.length; j += 1) {
      for (const ch of lines[j]) {
        if (ch === "{") { depth += 1; started = true; }
        else if (ch === "}") { depth -= 1; }
      }
      if (started && depth === 0) { end = j; break; }
    }
    const body = lines.slice(i, end + 1).join("\n");
    const locals = new Set();
    for (const lm of body.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
      locals.add(lm[1]);
    }
    for (const dm of body.matchAll(/\b(?:const|let|var)\s+\{([^}]+)\}\s*=/g)) {
      for (const part of dm[1].split(",")) {
        const target = part.includes(":") ? part.split(":")[1].trim() : part.trim();
        const clean = target.split("=")[0].trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(clean)) locals.add(clean);
      }
    }
    const paramMatch = lines[i].match(/\(([^)]*)\)/);
    if (paramMatch) {
      for (const pm of paramMatch[1].matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
        locals.add(pm[1]);
      }
    }
    funcs.set(name, { start: i + 1, end: end + 1, body, stripped: stripComments(body), locals });
  }
  return funcs;
}

const topLevelBindings = findTopLevelBindings();
const topLevelFunctions = findTopLevelFunctions();

function findStartupCallLine(name) {
  const re = new RegExp(`^${name}\\(`);
  const idx = lines.findIndex((line) => re.test(line));
  return idx === -1 ? -1 : idx + 1;
}

test("startup calls do not reference any top-level const/let declared later (no TDZ crash)", () => {
  const startupCalls = [
    "checkAndApplyHashSync",
    "loadSettings",
    "setAppLanguage",
    "updateR2Status",
    "fetchAndRenderR2Files",
    "fetchAndRenderCivitaiGallery",
    "ensureQueueView",
  ];
  const violations = [];

  for (const callName of startupCalls) {
    const callLine = findStartupCallLine(callName);
    assert.ok(callLine > 0, `expected top-level startup call ${callName}() in app.js`);

    const visited = new Set([callName]);
    const queue = [callName];
    while (queue.length > 0) {
      const fn = queue.shift();
      const info = topLevelFunctions.get(fn);
      if (!info) continue;

      for (const [name, declLine] of topLevelBindings.entries()) {
        if (declLine <= callLine || info.locals.has(name)) continue;
        const refRe = new RegExp(`(?<![.\\w$])${name}(?![\\w$])`);
        if (refRe.test(info.stripped)) {
          violations.push(
            `${callName}() (line ${callLine}) -> ${fn}() references '${name}' declared later at line ${declLine}`,
          );
        }
      }

      const calleeRe = /(?<![.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
      let match;
      while ((match = calleeRe.exec(info.stripped)) !== null) {
        const callee = match[1];
        if (topLevelFunctions.has(callee) && !visited.has(callee)) {
          visited.add(callee);
          queue.push(callee);
        }
      }
    }
  }

  assert.deepEqual(violations, [], `TDZ startup risk detected:\n${violations.join("\n")}`);
});

test("top-level statements outside functions do not reference later const/let bindings", () => {
  const inFunc = new Set();
  for (const info of topLevelFunctions.values()) {
    for (let l = info.start; l <= info.end; l += 1) inFunc.add(l);
  }
  const violations = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    if (inFunc.has(lineNo)) continue;
    const line = stripComments(lines[i]);
    if (!line.trim() || line.startsWith("import ")) continue;

    for (const [name, declLine] of topLevelBindings.entries()) {
      if (declLine <= lineNo) continue;
      if (new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).test(line)) {
        violations.push(`line ${lineNo} references '${name}' declared later at line ${declLine}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Top-level TDZ reference detected:\n${violations.join("\n")}`);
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
