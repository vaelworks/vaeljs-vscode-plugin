import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Manifest filenames recognized by VaelJS and this VS Code extension.
 * Checked in priority order within each directory.
 */
export const MANIFEST_FILE_NAMES = [
  "vael.jsonc",
  "vael.json",
  "vaeljs.jsonc",
  "vaeljs.json",
] as const;

export type ManifestFileName = (typeof MANIFEST_FILE_NAMES)[number];

export interface VaelTaskDefinition {
  name: string;
  command: string;
  description?: string;
  cwd?: string;
  dependencies?: string[];
}

export interface VaelManifest {
  name?: string;
  version?: string;
  description?: string;
  imports: Record<string, string>;
  tasks: Record<string, VaelTaskDefinition>;
  compat: {
    node?: boolean;
    nodeGlobals?: boolean;
  };
  workspaces: string[];
  raw: Record<string, unknown>;
}

export interface DiscoveredManifest {
  path: string;
  dir: string;
  manifest: VaelManifest;
}

const MAX_DISCOVERY_DEPTH = 64;

/**
 * Strips single-line (`//`), multi-line (`/* ... *\/`), and trailing commas
 * from JSONC text while preserving string literals accurately.
 */
export function stripJsonc(input: string): string {
  let out = "";
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    const next = input[i + 1];

    // String literal
    if (ch === '"') {
      out += ch;
      i++;
      while (i < len) {
        const sc = input[i];
        out += sc;
        i++;
        if (sc === "\\") {
          if (i < len) {
            out += input[i];
            i++;
          }
        } else if (sc === '"') {
          break;
        }
      }
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && input[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(input[i] === "*" && input[i + 1] === "/")) {
        if (input[i] === "\n") {
          out += "\n";
        }
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Remove trailing commas before `}` or `]` outside strings
  let cleaned = "";
  let j = 0;
  const clen = out.length;
  while (j < clen) {
    const ch = out[j];
    if (ch === '"') {
      cleaned += ch;
      j++;
      while (j < clen) {
        const sc = out[j];
        cleaned += sc;
        j++;
        if (sc === "\\") {
          if (j < clen) {
            cleaned += out[j];
            j++;
          }
        } else if (sc === '"') {
          break;
        }
      }
      continue;
    }

    if (ch === ",") {
      let k = j + 1;
      while (k < clen && /\s/.test(out[k])) {
        k++;
      }
      if (out[k] === "}" || out[k] === "]") {
        j++;
        continue;
      }
    }

    cleaned += ch;
    j++;
  }

  return cleaned;
}

export function parseVaelManifest(content: string): VaelManifest {
  const parsed = JSON.parse(stripJsonc(content)) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("VaelJS manifest root must be a JSON object");
  }
  const raw = parsed as Record<string, unknown>;

  const imports: Record<string, string> = {};
  if (raw.imports && typeof raw.imports === "object" && !Array.isArray(raw.imports)) {
    for (const [k, v] of Object.entries(raw.imports as Record<string, unknown>)) {
      if (typeof v === "string") {
        imports[k] = v;
      }
    }
  }

  const tasks: Record<string, VaelTaskDefinition> = {};
  if (raw.tasks && typeof raw.tasks === "object" && !Array.isArray(raw.tasks)) {
    for (const [name, value] of Object.entries(raw.tasks as Record<string, unknown>)) {
      if (typeof value === "string") {
        tasks[name] = { name, command: value };
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        const obj = value as Record<string, unknown>;
        if (typeof obj.command === "string") {
          tasks[name] = {
            name,
            command: obj.command,
            description: typeof obj.description === "string" ? obj.description : undefined,
            cwd: typeof obj.cwd === "string" ? obj.cwd : undefined,
            dependencies: Array.isArray(obj.dependencies)
              ? obj.dependencies.filter((d): d is string => typeof d === "string")
              : undefined,
          };
        }
      }
    }
  }

  const compat: VaelManifest["compat"] = {};
  if (raw.compat && typeof raw.compat === "object" && !Array.isArray(raw.compat)) {
    const obj = raw.compat as Record<string, unknown>;
    if (typeof obj.node === "boolean") {
      compat.node = obj.node;
    }
    if (typeof obj.nodeGlobals === "boolean") {
      compat.nodeGlobals = obj.nodeGlobals;
    }
  }

  const workspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces.filter((w): w is string => typeof w === "string")
    : [];

  return {
    name: typeof raw.name === "string" ? raw.name : undefined,
    version: typeof raw.version === "string" ? raw.version : undefined,
    description: typeof raw.description === "string" ? raw.description : undefined,
    imports,
    tasks,
    compat,
    workspaces,
    raw,
  };
}

export function findManifestInDir(
  dir: string,
  extraNames: readonly string[] = [],
): string | undefined {
  const names = [...MANIFEST_FILE_NAMES, ...extraNames];
  for (const name of names) {
    const candidate = path.join(dir, name);
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        return candidate;
      }
    } catch {
      // ignore missing
    }
  }
  return undefined;
}

export function discoverManifest(
  startPath: string,
  stopDir?: string,
  extraNames: readonly string[] = [],
): DiscoveredManifest | undefined {
  let current: string;
  try {
    const stat = fs.statSync(startPath);
    current = stat.isDirectory() ? startPath : path.dirname(startPath);
  } catch {
    current = path.dirname(startPath);
  }

  const resolvedStop = stopDir ? path.resolve(stopDir) : undefined;
  let dir = path.resolve(current);

  if (resolvedStop && !isWithinDir(dir, resolvedStop)) {
    return undefined;
  }

  for (let depth = 0; depth < MAX_DISCOVERY_DEPTH; depth++) {
    const candidate = findManifestInDir(dir, extraNames);
    if (candidate) {
      try {
        const content = fs.readFileSync(candidate, "utf8");
        const manifest = parseVaelManifest(content);
        return { path: candidate, dir, manifest };
      } catch {
        // Malformed manifest: stop searching upward rather than silently falling through.
        return undefined;
      }
    }

    if (resolvedStop && dir === resolvedStop) {
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }

  return undefined;
}

export function isManifestFilename(filePath: string): boolean {
  const base = path.basename(filePath);
  return (MANIFEST_FILE_NAMES as readonly string[]).includes(base);
}

export function isWithinDir(targetPath: string, rootDir: string): boolean {
  const rel = path.relative(rootDir, targetPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
