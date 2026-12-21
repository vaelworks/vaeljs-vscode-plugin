import test from "node:test";
import assert from "node:assert/strict";
import {
  isTestFilePath,
  parseTestFile,
  parseTestRunnerOutput,
} from "../dist-test/core/testDiscovery.mjs";

test("isTestFilePath matches VaelJS and Node test filenames", () => {
  assert.equal(isTestFilePath("/a/foo.test.vts"), true);
  assert.equal(isTestFilePath("/a/foo_test.ts"), true);
  assert.equal(isTestFilePath("/a/bar.test.mjs"), true);
  assert.equal(isTestFilePath("/a/app.vts"), false);
});

test("parseTestFile detects vael:test and node:test cases", () => {
  const vaelSrc = `
import { test } from "vael:test";
test("adds numbers", () => {});
Vael.test("subtracts numbers", () => {});
`;
  const parsedVael = parseTestFile(vaelSrc);
  assert.equal(parsedVael.framework, "vael");
  assert.equal(parsedVael.cases.length, 2);
  assert.equal(parsedVael.cases[0].name, "adds numbers");
  assert.equal(parsedVael.cases[1].name, "subtracts numbers");

  const nodeSrc = `
import { describe, it } from "node:test";
describe("math", () => {
  it("multiplies", () => {});
});
`;
  const parsedNode = parseTestFile(nodeSrc);
  assert.equal(parsedNode.framework, "node");
  assert.equal(parsedNode.cases.length, 2);
  assert.equal(parsedNode.cases[0].kind, "suite");
  assert.equal(parsedNode.cases[1].kind, "test");
});

test("parseTestRunnerOutput parses both TAP and VaelJS spec output", () => {
  const output = [
    "ok 1 - adds numbers",
    "not ok 2 - divides by zero",
    "ok 3 - skipped case # SKIP",
    "PASS loads manifest (4ms)",
    "FAIL rejects invalid json",
  ].join("\n");

  const outcomes = parseTestRunnerOutput(output);
  assert.equal(outcomes.length, 5);
  assert.equal(outcomes[0].status, "passed");
  assert.equal(outcomes[1].status, "failed");
  assert.equal(outcomes[2].status, "skipped");
  assert.equal(outcomes[3].status, "passed");
  assert.equal(outcomes[3].durationMs, 4);
  assert.equal(outcomes[4].status, "failed");
});
