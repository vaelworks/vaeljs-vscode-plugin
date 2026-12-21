import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  applyImportMap,
  resolveVaelSpecifier,
} from "../dist-test/ts-plugin/resolver.mjs";
import {
  normalizeRemoteSpecifier,
  remoteCacheKey,
} from "../dist-test/core/remoteCache.mjs";

test("applyImportMap supports exact and prefix mappings", () => {
  const imports = {
    "@std/": "gh:vaelworks/std@v1.0.0/",
    utils: "./src/utils.vts",
  };
  assert.equal(applyImportMap("utils", imports), "./src/utils.vts");
  assert.equal(
    applyImportMap("@std/path.ts", imports),
    "gh:vaelworks/std@v1.0.0/path.ts",
  );
});

test("resolveVaelSpecifier resolves built-ins, custom host .d.ts, blocked modules, and cached gh: modules", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vael-ts-plugin-test-"));
  try {
    const typesV8 = path.join(tmp, "types-v8");
    const remoteCache = path.join(tmp, "remote-cache");
    fs.mkdirSync(typesV8, { recursive: true });
    fs.mkdirSync(remoteCache, { recursive: true });

    const vjsDts = path.join(typesV8, "vjs.d.ts");
    fs.writeFileSync(vjsDts, 'declare module "vael:fs" { export function read(): string; }\n');

    const hostDts = path.join(tmp, "hearth.d.ts");
    fs.writeFileSync(hostDts, 'declare module "hearth:tools" { export function run(): void; }\n');

    const ghSpec = "gh:vaelworks/std@v1.0.0/mod.ts";
    const ghNorm = normalizeRemoteSpecifier(ghSpec);
    const ghCached = path.join(remoteCache, `${remoteCacheKey(ghNorm.canonicalUrl)}.ts`);
    fs.writeFileSync(ghCached, "export const ok = true;\n");

    const ws = {
      workspaceRoot: tmp,
      enable: true,
      enablePaths: [],
      disablePaths: [],
      hasManifest: true,
      defaultProfileId: "custom",
      nodeCompat: true,
      typesDirs: { v8: typesV8 },
      remoteCacheDir: remoteCache,
      imports: { "@std/": "gh:vaelworks/std@v1.0.0/" },
      manifestDir: tmp,
    };

    const profile = {
      id: "custom",
      extends: "v8",
      allowModules: ["vael:fs"],
      denyModules: ["vael:http"],
      hostSchemes: ["hearth:"],
      extraDtsFiles: [hostDts],
    };

    const resFs = resolveVaelSpecifier("vael:fs", path.join(tmp, "a.vts"), ws, profile);
    assert.equal(resFs.kind, "file");
    assert.equal(resFs.filePath, vjsDts);

    const resBlocked = resolveVaelSpecifier("vael:http", path.join(tmp, "a.vts"), ws, profile);
    assert.equal(resBlocked.kind, "blocked");

    const resHost = resolveVaelSpecifier("hearth:tools", path.join(tmp, "a.vts"), ws, profile);
    assert.equal(resHost.kind, "file");
    assert.equal(resHost.filePath, hostDts);

    const resGh = resolveVaelSpecifier("@std/mod.ts", path.join(tmp, "a.vts"), ws, profile);
    assert.equal(resGh.kind, "file");
    assert.equal(resGh.filePath, ghCached);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
