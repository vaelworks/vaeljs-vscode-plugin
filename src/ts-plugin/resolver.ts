import * as fs from "node:fs";
import * as path from "node:path";
import {
  isModuleAllowedByProfile,
  VaelRuntimeProfile,
} from "../core/profiles";
import { lookupRemoteCache } from "../core/remoteCache";

export interface TsPluginWorkspaceConfig {
  workspaceRoot: string;
  enable: boolean | null;
  enablePaths: string[];
  disablePaths: string[];
  hasManifest: boolean;
  defaultProfileId: string;
  nodeCompat: boolean;
  /** Directory containing generated `vjs types --out-dir` declarations per profile (`v8/`, `lite/`). */
  typesDirs: Record<string, string>;
  remoteCacheDir?: string;
  imports: Record<string, string>;
  manifestDir?: string;
}

export interface TsPluginConfig {
  enabled: boolean;
  workspaces: TsPluginWorkspaceConfig[];
  profiles: VaelRuntimeProfile[];
}

export type ResolvedSpecifierResult =
  | { kind: "file"; filePath: string; isExternalLibraryImport: boolean }
  | { kind: "blocked"; specifier: string; profileId: string }
  | { kind: "uncached-remote"; specifier: string; canonicalUrl: string }
  | { kind: "delegate" };

/**
 * Applies `vael.jsonc` import-map remapping (exact match or trailing-slash prefix).
 */
export function applyImportMap(
  specifier: string,
  imports: Record<string, string>,
): string {
  if (Object.prototype.hasOwnProperty.call(imports, specifier)) {
    return imports[specifier];
  }
  let bestPrefix = "";
  let bestTarget: string | undefined;
  for (const [key, target] of Object.entries(imports)) {
    if (key.endsWith("/") && specifier.startsWith(key) && key.length > bestPrefix.length) {
      bestPrefix = key;
      bestTarget = target;
    }
  }
  if (bestTarget !== undefined) {
    return bestTarget + specifier.slice(bestPrefix.length);
  }
  return specifier;
}

function findDtsInDir(typesDir: string, specifier: string): string | undefined {
  // Check common layouts emitted by `vjs types --out-dir`:
  // 1) `<typesDir>/vael/<subpath>.d.ts` or `<typesDir>/node/<subpath>.d.ts`
  // 2) `<typesDir>/vjs.d.ts` or `<typesDir>/index.d.ts` (bundled ambient declarations)
  const colonIdx = specifier.indexOf(":");
  if (colonIdx > 0) {
    const scheme = specifier.slice(0, colonIdx);
    const rest = specifier.slice(colonIdx + 1);
    const candidates = [
      path.join(typesDir, scheme, `${rest}.d.ts`),
      path.join(typesDir, scheme, rest, "index.d.ts"),
      path.join(typesDir, "modules", `${scheme}_${rest.replace(/\//g, "_")}.d.ts`),
      path.join(typesDir, "vjs.d.ts"),
      path.join(typesDir, "index.d.ts"),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Resolves a module specifier in a VaelJS-enabled file for the TypeScript Server Plugin.
 */
export function resolveVaelSpecifier(
  rawSpecifier: string,
  containingFile: string,
  workspace: TsPluginWorkspaceConfig,
  profile: VaelRuntimeProfile,
): ResolvedSpecifierResult {
  const mapped = applyImportMap(rawSpecifier, workspace.imports);

  // 1. Built-in `vael:*` / `node:*` or custom host schemes
  const isVael = mapped.startsWith("vael:");
  const isNode = mapped.startsWith("node:");
  const isCustomHost =
    profile.hostSchemes?.some((scheme) => mapped.startsWith(scheme)) ?? false;

  if (isVael || isNode || isCustomHost) {
    if (!isModuleAllowedByProfile(mapped, profile, workspace.nodeCompat)) {
      return { kind: "blocked", specifier: mapped, profileId: profile.id };
    }

    // Check profile's extra `.d.ts` files first (allows host overrides & custom schemes)
    for (const extra of profile.extraDtsFiles ?? []) {
      const resolvedExtra = path.isAbsolute(extra)
        ? extra
        : path.resolve(workspace.workspaceRoot, extra);
      if (fs.existsSync(resolvedExtra)) {
        try {
          const content = fs.readFileSync(resolvedExtra, "utf8");
          if (
            content.includes(`"${mapped}"`) ||
            content.includes(`'${mapped}'`)
          ) {
            return {
              kind: "file",
              filePath: resolvedExtra,
              isExternalLibraryImport: true,
            };
          }
        } catch {
          // ignore unreadable
        }
      }
    }

    const baseKey = profile.extends === "lite" ? "lite" : "v8";
    const typesDir = workspace.typesDirs[profile.id] ?? workspace.typesDirs[baseKey];
    if (typesDir) {
      const dts = findDtsInDir(typesDir, mapped);
      if (dts) {
        return { kind: "file", filePath: dts, isExternalLibraryImport: true };
      }
    }

    return { kind: "delegate" };
  }

  // 2. Remote specifiers (`gh:`, `github:`, `https:`)
  if (
    mapped.startsWith("gh:") ||
    mapped.startsWith("github:") ||
    mapped.startsWith("https://")
  ) {
    const lookup = lookupRemoteCache(mapped, workspace.remoteCacheDir);
    if (!lookup) {
      return { kind: "delegate" };
    }
    if (lookup.cachedFilePath) {
      return {
        kind: "file",
        filePath: lookup.cachedFilePath,
        isExternalLibraryImport: true,
      };
    }
    return {
      kind: "uncached-remote",
      specifier: mapped,
      canonicalUrl: lookup.specifier.canonicalUrl,
    };
  }

  // 3. Relative / manifest-mapped local paths with explicit `.vts` / `.vjs` / `.ts`
  const baseDir =
    mapped !== rawSpecifier && workspace.manifestDir
      ? workspace.manifestDir
      : path.dirname(containingFile);

  if (mapped.startsWith("./") || mapped.startsWith("../") || path.isAbsolute(mapped)) {
    const candidate = path.isAbsolute(mapped) ? mapped : path.resolve(baseDir, mapped);
    if (/\.(?:vts|vjs|ts|tsx|mts|js|jsx|mjs)$/i.test(candidate) && fs.existsSync(candidate)) {
      return { kind: "file", filePath: candidate, isExternalLibraryImport: false };
    }
    for (const ext of [".vts", ".vjs", ".ts", ".js"]) {
      if (fs.existsSync(candidate + ext)) {
        return {
          kind: "file",
          filePath: candidate + ext,
          isExternalLibraryImport: false,
        };
      }
    }
  }

  return { kind: "delegate" };
}
