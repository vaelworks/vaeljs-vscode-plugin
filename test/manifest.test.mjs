import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  discoverManifest,
  parseVaelManifest,
  stripJsonc,
} from "../dist-test/core/manifest.mjs";

test("stripJsonc handles comments, URLs inside strings, and trailing commas", () => {
  const input = `{
    // line comment
    "name": "@vael/demo",
    /* block comment */
    "imports": {
      "httpmod": "https://example.com/a//b.ts",
    },
  }`;
  const parsed = JSON.parse(stripJsonc(input));
  assert.equal(parsed.name, "@vael/demo");
  assert.equal(parsed.imports.httpmod, "https://example.com/a//b.ts");
});

test("parseVaelManifest extracts imports, tasks, and compat", () => {
  const manifest = parseVaelManifest(`{
    "name": "@vael/app",
    "imports": {
      "@std/": "gh:vaelworks/std@v1.0.0/",
      "utils": "./src/utils.vts",
    },
    "compat": { "node": true },
    "tasks": {
      "check": "vjs test",
      "build": {
        "command": "vjs ./eng/build.vts",
        "description": "Build project",
        "dependencies": ["check"],
      },
    },
  }`);

  assert.equal(manifest.name, "@vael/app");
  assert.equal(manifest.imports["utils"], "./src/utils.vts");
  assert.equal(manifest.compat.node, true);
  assert.equal(manifest.tasks.check.command, "vjs test");
  assert.equal(manifest.tasks.build.description, "Build project");
  assert.deepEqual(manifest.tasks.build.dependencies, ["check"]);
});

test("discoverManifest finds vael.jsonc and vaeljs.jsonc upward within stopDir", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vael-manifest-test-"));
  try {
    const nested = path.join(tmp, "packages", "a", "src");
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "vaeljs.jsonc"),
      `{ "name": "@vael/root", "tasks": { "dev": "vjs ./main.vts" } }`,
      "utf8",
    );

    const found = discoverManifest(nested, tmp);
    assert.ok(found);
    assert.equal(path.basename(found.path), "vaeljs.jsonc");
    assert.equal(found.manifest.tasks.dev.command, "vjs ./main.vts");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
