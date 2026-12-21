import * as path from "node:path";

export type TestFrameworkKind = "vael" | "node" | "mixed" | "unknown";

export interface DiscoveredTestCase {
  name: string;
  line: number; // 0-based
  kind: "test" | "suite";
}

export interface ParsedTestFile {
  framework: TestFrameworkKind;
  cases: DiscoveredTestCase[];
}

export interface ParsedTestOutcome {
  name: string;
  status: "passed" | "failed" | "skipped";
  durationMs?: number;
  message?: string;
}

const TEST_FILE_PATTERN = /(?:^|[._-])test\.(?:vts|vjs|ts|tsx|mts|js|jsx|mjs)$/i;

export function isTestFilePath(filePath: string): boolean {
  const base = path.basename(filePath);
  return TEST_FILE_PATTERN.test(base);
}

/**
 * Detects whether a file uses `vael:test`, `node:test`, both, or neither,
 * and extracts top-level / nested test & describe names with 0-based line numbers.
 */
export function parseTestFile(source: string): ParsedTestFile {
  const hasVaelTest =
    /['"]vael:test['"]/.test(source) || /\bVael\.test\s*\(/.test(source);
  const hasNodeTest = /['"]node:test['"]/.test(source);

  let framework: TestFrameworkKind = "unknown";
  if (hasVaelTest && hasNodeTest) {
    framework = "mixed";
  } else if (hasVaelTest) {
    framework = "vael";
  } else if (hasNodeTest) {
    framework = "node";
  }

  const cases: DiscoveredTestCase[] = [];
  const lines = source.split(/\r?\n/);

  // Matches:
  //   Vael.test("name", ...)
  //   test("name", ...) / test.only("name", ...) / test.skip("name", ...)
  //   it("name", ...) / describe("name", ...) / suite("name", ...)
  const callRegex =
    /^\s*(?:await\s+)?(?:Vael\.)?(test|it|describe|suite)(?:\.(?:only|skip|todo|ignore))?\s*\(\s*(['"`])((?:\\.|(?!\2).)+)\2/;

  for (let i = 0; i < lines.length; i++) {
    const match = callRegex.exec(lines[i]);
    if (!match) {
      continue;
    }
    const fnName = match[1];
    const testName = match[3].replace(/\\(['"`\\])/g, "$1");
    cases.push({
      name: testName,
      line: i,
      kind: fnName === "describe" || fnName === "suite" ? "suite" : "test",
    });
  }

  return { framework, cases };
}

/**
 * Parses output lines from `vjs test` or `node --test` (TAP / spec style) into
 * structured test outcomes.
 */
export function parseTestRunnerOutput(output: string): ParsedTestOutcome[] {
  const outcomes: ParsedTestOutcome[] = [];
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    // TAP format (node --test / TAP reporters):
    //   ok 1 - test name
    //   not ok 2 - test name
    //   ok 3 - test name # SKIP
    const tapMatch = /^(ok|not ok)\s+\d+\s*-\s*(.+?)(?:\s+#\s*(SKIP|TODO).*)?$/i.exec(line);
    if (tapMatch) {
      const ok = tapMatch[1].toLowerCase() === "ok";
      const directive = tapMatch[3]?.toUpperCase();
      outcomes.push({
        name: tapMatch[2].trim(),
        status: directive ? "skipped" : ok ? "passed" : "failed",
      });
      continue;
    }

    // VaelJS / spec format:
    //   PASS name (12ms) / ok name ... / ✔ name (12ms)
    //   FAIL name / ✖ name
    //   SKIP name / ignored name
    const vjsMatch =
      /^(?:(PASS|ok|✓|✔)|(FAIL|FAILED|✗|✖)|(SKIP|SKIPPED|IGNORED))\s+(.+?)(?:\s+\((\d+(?:\.\d+)?)ms\))?$/i.exec(
        line,
      );
    if (vjsMatch) {
      const status = vjsMatch[1]
        ? "passed"
        : vjsMatch[2]
          ? "failed"
          : "skipped";
      outcomes.push({
        name: vjsMatch[4].trim(),
        status,
        durationMs: vjsMatch[5] ? Number(vjsMatch[5]) : undefined,
      });
    }
  }

  return outcomes;
}
