import * as path from "node:path";

export type BaseDeclarationProfile = "v8" | "lite" | "none";

/**
 * Describes a VaelJS runtime profile (either built-in `v8`/`lite` or a
 * downstream tool profile registered via `vaeljs.profiles` or the extension API).
 */
export interface VaelRuntimeProfile {
  /** Unique profile identifier (e.g. "v8", "lite", "vaelhearth"). */
  id: string;
  /** Human-readable display label. */
  label?: string;
  /** Base VaelJS built-in declaration profile. Defaults to "v8". */
  extends?: BaseDeclarationProfile;
  /** Workspace-relative path prefixes where this profile automatically applies. */
  paths?: string[];
  /** Marker or manifest filenames that trigger this profile in a directory. */
  triggerFiles?: string[];
  /**
   * Optional allowlist of built-in module specifiers or wildcard prefixes
   * (e.g. `["vael:os/*", "vael:fs", "vael:test"]`).
   * When omitted, all built-ins from `extends` are allowed.
   */
  allowModules?: string[];
  /**
   * Optional denylist of built-in module specifiers or wildcard prefixes.
   * Always overrides `allowModules`.
   */
  denyModules?: string[];
  /** Override whether `node:*` compatibility modules are enabled. */
  nodeCompat?: boolean;
  /** Paths (absolute or workspace-relative) to `.d.ts` files for extra host modules. */
  extraDtsFiles?: string[];
  /** Optional extra module specifier prefixes provided by this host (e.g. `["hearth:"]`). */
  hostSchemes?: string[];
  /** Optional executable override for running scripts/types/tasks in this profile. */
  executablePath?: string;
  /** Optional custom LSP command + args (e.g. `["vh", "lsp", "--stdio"]`). */
  lspCommand?: string[];
  /** Source of registration (built-in, settings, or sibling extension ID). */
  source?: string;
}

export const BUILTIN_PROFILES: readonly VaelRuntimeProfile[] = [
  {
    id: "v8",
    label: "VaelJS (V8)",
    extends: "v8",
    nodeCompat: true,
    source: "builtin",
  },
  {
    id: "lite",
    label: "VaelJS Lite (QuickJS)",
    extends: "lite",
    nodeCompat: true,
    source: "builtin",
  },
];

function matchesModulePattern(specifier: string, pattern: string): boolean {
  if (pattern === "*") {
    return true;
  }
  if (pattern.endsWith("*")) {
    return specifier.startsWith(pattern.slice(0, -1));
  }
  return specifier === pattern;
}

/**
 * Checks whether a built-in module specifier (`vael:*` or `node:*`) is allowed
 * under the given profile and workspace `nodeCompat` default.
 */
export function isModuleAllowedByProfile(
  specifier: string,
  profile: VaelRuntimeProfile,
  defaultNodeCompat: boolean,
): boolean {
  const isNode = specifier.startsWith("node:");
  const isVael = specifier.startsWith("vael:");

  if (isNode) {
    const nodeAllowed = profile.nodeCompat ?? defaultNodeCompat;
    if (!nodeAllowed) {
      return false;
    }
  }

  // Custom host schemes declared by the profile are always allowed
  if (profile.hostSchemes?.some((scheme) => specifier.startsWith(scheme))) {
    return true;
  }

  if (profile.denyModules?.some((pat) => matchesModulePattern(specifier, pat))) {
    return false;
  }

  if (isVael || isNode) {
    if (profile.extends === "none" && !profile.allowModules) {
      return false;
    }
    if (profile.allowModules && profile.allowModules.length > 0) {
      return profile.allowModules.some((pat) => matchesModulePattern(specifier, pat));
    }
  }

  return true;
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

export class ProfileRegistry {
  private readonly profiles = new Map<string, VaelRuntimeProfile>();
  private readonly listeners = new Set<() => void>();

  constructor() {
    for (const builtin of BUILTIN_PROFILES) {
      this.profiles.set(builtin.id, { ...builtin });
    }
  }

  register(profile: VaelRuntimeProfile): () => void {
    const normalized: VaelRuntimeProfile = {
      ...profile,
      extends: profile.extends ?? "v8",
    };
    this.profiles.set(normalized.id, normalized);
    this.notify();
    return () => {
      const current = this.profiles.get(normalized.id);
      if (current === normalized) {
        this.profiles.delete(normalized.id);
        const builtin = BUILTIN_PROFILES.find((b) => b.id === normalized.id);
        if (builtin) {
          this.profiles.set(builtin.id, { ...builtin });
        }
        this.notify();
      }
    };
  }

  setSettingsProfiles(profiles: readonly VaelRuntimeProfile[]): void {
    for (const [id, existing] of this.profiles.entries()) {
      if (existing.source === "settings") {
        this.profiles.delete(id);
      }
    }
    for (const builtin of BUILTIN_PROFILES) {
      if (!this.profiles.has(builtin.id)) {
        this.profiles.set(builtin.id, { ...builtin });
      }
    }
    for (const p of profiles) {
      if (!p.id) {
        continue;
      }
      this.profiles.set(p.id, {
        ...p,
        extends: p.extends ?? "v8",
        source: "settings",
      });
    }
    this.notify();
  }

  get(id: string): VaelRuntimeProfile | undefined {
    return this.profiles.get(id);
  }

  list(): VaelRuntimeProfile[] {
    return Array.from(this.profiles.values());
  }

  allTriggerFiles(): string[] {
    const out = new Set<string>();
    for (const profile of this.profiles.values()) {
      for (const f of profile.triggerFiles ?? []) {
        out.add(f);
      }
    }
    return Array.from(out);
  }

  /**
   * Resolves the most specific profile for `filePath` within `workspaceRoot`.
   * Path-matched profiles take precedence over `defaultProfileId`.
   */
  resolveForPath(
    workspaceRoot: string,
    filePath: string,
    defaultProfileId: string,
  ): VaelRuntimeProfile {
    const rel = path.relative(path.resolve(workspaceRoot), path.resolve(filePath));
    const relPosix =
      rel.startsWith("..") || path.isAbsolute(rel) ? "" : normalizePosix(rel);

    let best: { profile: VaelRuntimeProfile; specificity: number } | undefined;

    if (relPosix) {
      for (const profile of this.profiles.values()) {
        for (const rawRule of profile.paths ?? []) {
          const rule = normalizePosix(rawRule);
          const matches =
            rule === "" ||
            rule === "." ||
            relPosix === rule ||
            relPosix.startsWith(rule + "/");
          if (!matches) {
            continue;
          }
          const specificity = rule === "" || rule === "." ? 0 : rule.split("/").length;
          if (!best || specificity > best.specificity) {
            best = { profile, specificity };
          }
        }
      }
    }

    if (best) {
      return best.profile;
    }

    return (
      this.profiles.get(defaultProfileId) ??
      this.profiles.get("v8") ??
      BUILTIN_PROFILES[0]
    );
  }

  onDidChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  }
}
