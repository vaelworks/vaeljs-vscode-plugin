import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  lookupRemoteCache,
  normalizeRemoteSpecifier,
  remoteCacheKey,
  resolveDefaultRemoteCacheDir,
} from "../dist-test/core/remoteCache.mjs";

test("normalizeRemoteSpecifier handles gh:, github:, and https:", () => {
  const gh = normalizeRemoteSpecifier("gh:vaelworks/std@v1.2.3/path/mod.ts");
  assert.ok(gh);
  assert.equal(gh.kind, "github");
  assert.equal(
    gh.canonicalUrl,
    "https://raw.githubusercontent.com/vaelworks/std/v1.2.3/path/mod.ts",
  );
  assert.equal(gh.extension, ".ts");

  const github = normalizeRemoteSpecifier("github:owner/repo@main/index.vts");
  assert.ok(github);
  assert.equal(
    github.canonicalUrl,
    "https://raw.githubusercontent.com/owner/repo/main/index.vts",
  );

  const httpsMod = normalizeRemoteSpecifier("https://example.com/lib/mod.ts?v=1");
  assert.ok(httpsMod);
  assert.equal(httpsMod.kind, "https");
  assert.equal(httpsMod.extension, ".ts");
});

test("resolveDefaultRemoteCacheDir honors absolute XDG_CACHE_HOME", () => {
  const dir = resolveDefaultRemoteCacheDir({
    XDG_CACHE_HOME: "/custom/cache",
    HOME: "/home/dev",
  });
  assert.equal(dir, path.join("/custom/cache", "vaeljs", "packages"));
});

test("lookupRemoteCache finds cached SHA-256 entry on disk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vael-remote-cache-"));
  try {
    const spec = "gh:vaelworks/demo@v1.0.0/mod.ts";
    const norm = normalizeRemoteSpecifier(spec);
    const key = remoteCacheKey(norm.canonicalUrl);
    const cached = path.join(tmp, `${key}.ts`);
    fs.writeFileSync(cached, "export const x = 1;\n", "utf8");

    const found = lookupRemoteCache(spec, tmp);
    assert.ok(found);
    assert.equal(found.cachedFilePath, cached);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
