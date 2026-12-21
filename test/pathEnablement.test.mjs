import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePathEnablement } from "../dist-test/core/pathEnablement.mjs";

const ROOT = "/workspace/project";

test("auto-enables when manifest exists and enable is null", () => {
  const res = evaluatePathEnablement(ROOT, `${ROOT}/src/app.vts`, {
    enable: null,
    enablePaths: [],
    disablePaths: [],
    hasManifest: true,
  });
  assert.equal(res.enabled, true);
  assert.equal(res.reason, "manifest-auto");
});

test("stays disabled when no manifest and enable is null", () => {
  const res = evaluatePathEnablement(ROOT, `${ROOT}/src/app.ts`, {
    enable: null,
    enablePaths: [],
    disablePaths: [],
    hasManifest: false,
  });
  assert.equal(res.enabled, false);
  assert.equal(res.reason, "disabled-default");
});

test("enablePaths enables specific subdirectory when enable is false", () => {
  const enabled = evaluatePathEnablement(ROOT, `${ROOT}/eng/build.vts`, {
    enable: false,
    enablePaths: ["eng"],
    disablePaths: [],
    hasManifest: false,
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.reason, "enablePaths");

  const other = evaluatePathEnablement(ROOT, `${ROOT}/ui/app.ts`, {
    enable: false,
    enablePaths: ["eng"],
    disablePaths: [],
    hasManifest: false,
  });
  assert.equal(other.enabled, false);
});

test("disablePaths overrides enable=true and equal-specificity enablePaths", () => {
  const disabled = evaluatePathEnablement(ROOT, `${ROOT}/ui/page.ts`, {
    enable: true,
    enablePaths: ["ui"],
    disablePaths: ["ui"],
    hasManifest: true,
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.reason, "disablePaths");
});

test("more specific nested enablePaths overrides broader disablePaths", () => {
  const res = evaluatePathEnablement(ROOT, `${ROOT}/ui/scripts/gen.vts`, {
    enable: true,
    enablePaths: ["ui/scripts"],
    disablePaths: ["ui"],
    hasManifest: true,
  });
  assert.equal(res.enabled, true);
  assert.equal(res.reason, "enablePaths");
});
