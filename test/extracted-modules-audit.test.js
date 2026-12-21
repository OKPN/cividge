import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const EXTRACTED_MODULES = [
  "api/kv-operations.js",
  "ui/gateway-settings.js",
  "storage/domain-helpers.js",
  "managed/managed-ui.js",
  "managed/managed-actions.js",
  "managed/managed-render.js",
  "managed/managed-fetch.js",
  "upload/queue-view.js",
  "storage/domains.js",
  "storage/settings-sync.js",
  "ui/onboarding.js",
  "ui/upload-api-settings.js",
  "ui/url-palette.js",
  "ui/dialogs.js",
  "media/archive.js",
];

test("extracted modules have no unresolved references to app.js top-level bindings", () => {
  const appText = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const appNames = new Set();
  for (const m of appText.matchAll(/^(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm)) appNames.add(m[1]);
  for (const m of appText.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm)) appNames.add(m[1]);

  const missing = [];
  for (const rel of EXTRACTED_MODULES) {
    const txt = readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
    const stripped = txt.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const declared = new Set();

    for (const m of stripped.matchAll(/import\s+(?:\{([^}]+)\}|([A-Za-z_$][A-Za-z0-9_$]*))/g)) {
      if (m[1]) {
        for (const part of m[1].split(",")) {
          const clean = (part.includes(" as ") ? part.split(" as ")[1] : part).trim();
          if (clean) declared.add(clean);
        }
      }
      if (m[2]) declared.add(m[2]);
    }
    for (const m of stripped.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) declared.add(m[1]);
    for (const m of stripped.matchAll(/\b(?:const|let|var)\s+\{([^}]+)\}/g)) {
      for (const part of m[1].split(",")) {
        const target = part.includes(":") ? part.split(":")[1] : part;
        const clean = target.split("=")[0].trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(clean)) declared.add(clean);
      }
    }
    for (const m of stripped.matchAll(/\bfunction\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\(([\s\S]*?)\)/g)) {
      for (const dm of m[1].matchAll(/\{([^}]+)\}/g)) {
        for (const part of dm[1].split(",")) {
          const target = part.includes(":") ? part.split(":")[1] : part;
          const clean = target.split("=")[0].trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(clean)) declared.add(clean);
        }
      }
    }
    for (const m of stripped.matchAll(/\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) declared.add(m[1]);

    const codeOnly = stripped
      .replace(/`(?:\\[\s\S]|[^`\\])*`/g, (m) => {
        const exprs = [...m.matchAll(/\$\{([^}]*)\}/g)].map((e) => e[1]).join(" ; ");
        return " " + exprs + " ";
      })
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""');

    for (const name of appNames) {
      if (declared.has(name)) continue;
      if (new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).test(codeOnly)) {
        missing.push(`${rel}: unresolved reference '${name}'`);
      }
    }
  }

  assert.deepEqual(missing, [], `Unresolved app.js bindings in extracted modules:\n${missing.join("\n")}`);
});
