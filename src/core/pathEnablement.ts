import * as path from "node:path";

export interface PathEnablementConfig {
  /**
   * `true` = always enabled (unless matched by `disablePaths`),
   * `false` = disabled (unless matched by `enablePaths`),
   * `null` / `undefined` = auto-enable when a manifest (`vael.jsonc`, `vaeljs.jsonc`, etc.) exists in the workspace or ancestor dir.
   */
  enable: boolean | null | undefined;
  /** Workspace-relative paths where VaelJS is explicitly enabled. */
  enablePaths: readonly string[];
  /** Workspace-relative paths where VaelJS is explicitly disabled. */
  disablePaths: readonly string[];
  /** Whether a manifest was detected for this workspace / file ancestry. */
  hasManifest: boolean;
}

export interface PathEnablementResult {
  enabled: boolean;
  reason:
    | "disablePaths"
    | "enablePaths"
    | "enable-setting"
    | "manifest-auto"
    | "disabled-default";
  matchedRule?: string;
}

function normalizePosixRelative(workspaceRoot: string, targetPath: string): string | undefined {
  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return undefined;
  }
  return rel.split(path.sep).join("/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function normalizeRulePath(rule: string): string {
  return rule
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function matchesPrefix(relPosix: string, rulePosix: string): boolean {
  if (rulePosix === "" || rulePosix === ".") {
    return true;
  }
  if (relPosix === rulePosix) {
    return true;
  }
  return relPosix.startsWith(rulePosix + "/");
}

function findLongestMatch(
  relPosix: string,
  rules: readonly string[],
): { rule: string; specificity: number } | undefined {
  let best: { rule: string; specificity: number } | undefined;
  for (const rawRule of rules) {
    const normalized = normalizeRulePath(rawRule);
    if (!matchesPrefix(relPosix, normalized)) {
      continue;
    }
    const specificity = normalized === "" || normalized === "." ? 0 : normalized.split("/").length;
    if (!best || specificity > best.specificity) {
      best = { rule: rawRule, specificity };
    }
  }
  return best;
}

/**
 * Evaluates Deno-style path enablement for `filePath` within `workspaceRoot`.
 *
 * Precedence:
 * 1. Most specific path rule between `enablePaths` and `disablePaths`.
 *    On equal specificity (or exact same path), `disablePaths` wins.
 * 2. Explicit `enable: true` or `enable: false`.
 * 3. Manifest auto-detection (`hasManifest === true` when `enable == null`).
 */
export function evaluatePathEnablement(
  workspaceRoot: string,
  filePath: string,
  config: PathEnablementConfig,
): PathEnablementResult {
  const relPosix = normalizePosixRelative(workspaceRoot, filePath);
  if (relPosix === undefined) {
    return { enabled: false, reason: "disabled-default" };
  }

  const enableMatch = findLongestMatch(relPosix, config.enablePaths);
  const disableMatch = findLongestMatch(relPosix, config.disablePaths);

  if (disableMatch && (!enableMatch || disableMatch.specificity >= enableMatch.specificity)) {
    return {
      enabled: false,
      reason: "disablePaths",
      matchedRule: disableMatch.rule,
    };
  }

  if (enableMatch) {
    return {
      enabled: true,
      reason: "enablePaths",
      matchedRule: enableMatch.rule,
    };
  }

  if (config.enable === true) {
    return { enabled: true, reason: "enable-setting" };
  }
  if (config.enable === false) {
    return { enabled: false, reason: "disabled-default" };
  }

  if (config.hasManifest) {
    return { enabled: true, reason: "manifest-auto" };
  }

  return { enabled: false, reason: "disabled-default" };
}
