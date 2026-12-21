import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type RemoteSpecifierKind = "github" | "https";

export interface NormalizedRemoteSpecifier {
  kind: RemoteSpecifierKind;
  original: string;
  canonicalUrl: string;
  extension: ".ts" | ".tsx" | ".js" | ".jsx" | ".mjs" | ".d.ts";
}

export interface RemoteCacheLookup {
  specifier: NormalizedRemoteSpecifier;
  cacheKey: string;
  /** Path to the cached module file if found on disk. */
  cachedFilePath?: string;
}

/**
 * Resolves VaelJS's default remote package cache directory:
 * `$XDG_CACHE_HOME/vaeljs/packages` (when absolute), otherwise
 * `$HOME/.cache/vaeljs/packages` (or `%USERPROFILE%\.cache\vaeljs\packages`).
 */
export function resolveDefaultRemoteCacheDir(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const xdg = env.XDG_CACHE_HOME;
  if (xdg && path.isAbsolute(xdg)) {
    return path.join(xdg, "vaeljs", "packages");
  }
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (!home) {
    return undefined;
  }
  return path.join(home, ".cache", "vaeljs", "packages");
}

function inferExtension(urlPath: string): NormalizedRemoteSpecifier["extension"] {
  const clean = urlPath.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".d.ts")) return ".d.ts";
  if (clean.endsWith(".tsx")) return ".tsx";
  if (clean.endsWith(".ts") || clean.endsWith(".mts") || clean.endsWith(".vts")) return ".ts";
  if (clean.endsWith(".jsx")) return ".jsx";
  if (clean.endsWith(".mjs")) return ".mjs";
  return ".js";
}

/**
 * Normalizes `gh:owner/repo@ref/path`, `github:owner/repo@ref/path`, or
 * `https://...` specifiers into their canonical HTTPS URL matching `vaeljs-remote`.
 */
export function normalizeRemoteSpecifier(
  specifier: string,
): NormalizedRemoteSpecifier | undefined {
  if (specifier.startsWith("https://")) {
    try {
      const parsed = new URL(specifier);
      return {
        kind: "https",
        original: specifier,
        canonicalUrl: parsed.toString(),
        extension: inferExtension(parsed.pathname),
      };
    } catch {
      return undefined;
    }
  }

  const ghPrefix = specifier.startsWith("gh:")
    ? "gh:"
    : specifier.startsWith("github:")
      ? "github:"
      : undefined;

  if (!ghPrefix) {
    return undefined;
  }

  // Expected: owner/repo@ref/path/to/file.ts
  const body = specifier.slice(ghPrefix.length);
  const atIndex = body.indexOf("@");
  if (atIndex <= 0) {
    return undefined;
  }
  const repoPart = body.slice(0, atIndex);
  const rest = body.slice(atIndex + 1);
  const slashAfterRef = rest.indexOf("/");
  if (slashAfterRef <= 0 || slashAfterRef === rest.length - 1) {
    return undefined;
  }

  const [owner, repo, extra] = repoPart.split("/");
  if (!owner || !repo || extra !== undefined) {
    return undefined;
  }

  const ref = rest.slice(0, slashAfterRef);
  const filePath = rest.slice(slashAfterRef + 1);
  const canonicalUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filePath}`;

  return {
    kind: "github",
    original: specifier,
    canonicalUrl,
    extension: inferExtension(filePath),
  };
}

export function remoteCacheKey(canonicalUrl: string): string {
  return crypto.createHash("sha256").update(canonicalUrl, "utf8").digest("hex");
}

/**
 * Looks up a cached remote module in VaelJS's local cache directory.
 *
 * NOTE: Upstream `vaeljs-remote` stores bodies keyed by SHA-256 of the canonical
 * URL (and may also expose `.ts`/`.d.ts` or extensionless body files). We probe
 * the known candidate filenames cleanly so this adapter stays resilient as
 * upstream finalizes HTTP module LSP/cache conventions.
 */
export function lookupRemoteCache(
  specifier: string,
  cacheDir?: string,
): RemoteCacheLookup | undefined {
  const normalized = normalizeRemoteSpecifier(specifier);
  if (!normalized) {
    return undefined;
  }
  const key = remoteCacheKey(normalized.canonicalUrl);
  const dir = cacheDir || resolveDefaultRemoteCacheDir();
  if (!dir) {
    return { specifier: normalized, cacheKey: key };
  }

  const candidates = [
    path.join(dir, `${key}${normalized.extension}`),
    path.join(dir, `${key}.d.ts`),
    path.join(dir, `${key}.body`),
    path.join(dir, key),
  ];

  for (const candidate of candidates) {
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        return {
          specifier: normalized,
          cacheKey: key,
          cachedFilePath: candidate,
        };
      }
    } catch {
      // continue probing
    }
  }

  return { specifier: normalized, cacheKey: key };
}
