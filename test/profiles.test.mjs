import test from "node:test";
import assert from "node:assert/strict";
import {
  isModuleAllowedByProfile,
  ProfileRegistry,
} from "../dist-test/core/profiles.mjs";

test("ProfileRegistry resolves path-specific tool profile over default", () => {
  const registry = new ProfileRegistry();
  const dispose = registry.register({
    id: "vaelhearth",
    label: "Vaelhearth",
    extends: "lite",
    paths: [".vael"],
    allowModules: ["vael:os/*", "vael:fs", "vael:path"],
    denyModules: ["vael:os/exec"],
    nodeCompat: false,
    hostSchemes: ["hearth:"],
  });

  const resolved = registry.resolveForPath("/repo", "/repo/.vael/tasks/build.ts", "v8");
  assert.equal(resolved.id, "vaelhearth");

  const fallback = registry.resolveForPath("/repo", "/repo/src/index.vts", "v8");
  assert.equal(fallback.id, "v8");

  assert.equal(isModuleAllowedByProfile("vael:os/env", resolved, true), true);
  assert.equal(isModuleAllowedByProfile("vael:os/exec", resolved, true), false);
  assert.equal(isModuleAllowedByProfile("vael:http", resolved, true), false);
  assert.equal(isModuleAllowedByProfile("node:fs", resolved, true), false);
  assert.equal(isModuleAllowedByProfile("hearth:tools", resolved, true), true);

  dispose();
  const afterDispose = registry.resolveForPath("/repo", "/repo/.vael/tasks/build.ts", "v8");
  assert.equal(afterDispose.id, "v8");
});
