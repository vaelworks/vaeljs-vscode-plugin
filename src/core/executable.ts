import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface ResolveExecutableOptions {
  configuredPath?: string;
  names?: readonly string[];
  workspaceRoot?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) {
      return false;
    }
    if (platform === "win32") {
      return true;
    }
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function withPlatformExtensions(name: string, platform: NodeJS.Platform): string[] {
  if (platform !== "win32") {
    return [name];
  }
  if (/\.(exe|cmd|bat)$/i.test(name)) {
    return [name];
  }
  return [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name];
}

export interface ResolveVaelBinaryOptions {
  /** Whether to prefer `vjs-lite` (`lite`) or `vjs` (`v8`). */
  runtime: "v8" | "lite";
  /** Highest-priority override (e.g. from a custom Runtime Profile). */
  profileExecutablePath?: string;
  /** Explicit `vaeljs.vjsPath` setting. */
  vjsPath?: string;
  /** Explicit `vaeljs.vjsLitePath` setting. */
  vjsLitePath?: string;
  /** Fallback `vaeljs.executablePath` setting. */
  fallbackExecutablePath?: string;
  workspaceRoot?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

/**
 * Resolves the `vjs` or `vjs-lite` binary using explicit overrides first:
 * 1. `profileExecutablePath`
 * 2. `vjsLitePath` (for `lite`) or `vjsPath` (for `v8`)
 * 3. `fallbackExecutablePath`
 * 4. `PATH`, `~/.local/bin`, `~/.vaeljs/bin`, `~/.cargo/bin`
 */
export function resolveVaelBinary(options: ResolveVaelBinaryOptions): string | undefined {
  const configuredCandidates = [
    options.profileExecutablePath,
    options.runtime === "lite" ? options.vjsLitePath : options.vjsPath,
    options.fallbackExecutablePath,
  ].filter((p): p is string => Boolean(p && p.trim() !== ""));

  for (const configuredPath of configuredCandidates) {
    const found = resolveExecutable({
      configuredPath,
      names: [],
      workspaceRoot: options.workspaceRoot,
      env: options.env,
      platform: options.platform,
    });
    if (found) {
      return found;
    }
  }

  const names = options.runtime === "lite" ? ["vjs-lite", "vjs"] : ["vjs", "vjs-lite"];
  return resolveExecutable({
    names,
    workspaceRoot: options.workspaceRoot,
    env: options.env,
    platform: options.platform,
  });
}

export function getDefaultSearchDirs(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const pathImpl = platform === "win32" ? path.win32 : path.posix;
  const delimiter = platform === "win32" ? ";" : ":";
  const seen = new Set<string>();
  const dirs: string[] = [];

  const push = (dir: string | undefined) => {
    const trimmed = dir?.trim();
    if (!trimmed) {
      return;
    }
    const key = platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(trimmed);
    }
  };

  push(env.VAELJS_INSTALL_DIR);
  push(env.VAEL_INSTALL_DIR);
  push(env.XDG_BIN_HOME);

  const pathEnv = env.PATH || env.Path || "";
  for (const entry of pathEnv.split(delimiter)) {
    push(entry);
  }

  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (home) {
    push(pathImpl.join(home, ".local", "bin"));
    push(pathImpl.join(home, ".vaeljs", "bin"));
    push(pathImpl.join(home, ".cargo", "bin"));
  }

  if (platform === "win32") {
    if (env.LOCALAPPDATA) {
      push(pathImpl.join(env.LOCALAPPDATA, "Programs", "bin"));
    }
    if (home) {
      push(pathImpl.join(home, "AppData", "Local", "Programs", "bin"));
    }
    push(env.ProgramFiles ? pathImpl.join(env.ProgramFiles, "bin") : undefined);
    push("C:\\Program Files\\bin");
    push(
      env["ProgramFiles(x86)"]
        ? pathImpl.join(env["ProgramFiles(x86)"], "bin")
        : undefined,
    );
    push("C:\\Program Files (x86)\\bin");
    push("C:\\Program Files(86)\\bin");
    push(env.ProgramData ? pathImpl.join(env.ProgramData, "vaeljs", "bin") : undefined);
    push("C:\\ProgramData\\vaeljs\\bin");
    push("C:\\Program Data\\vaeljs\\bin");
  }

  return dirs;
}

export function resolveExecutable(options: ResolveExecutableOptions = {}): string | undefined {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const names = options.names ?? ["vjs"];

  if (options.configuredPath && options.configuredPath.trim() !== "") {
    const raw = options.configuredPath.trim();
    const candidate =
      options.workspaceRoot && !path.isAbsolute(raw)
        ? path.resolve(options.workspaceRoot, raw)
        : raw;
    if (isExecutableFile(candidate, platform)) {
      return candidate;
    }
  }

  const searchDirs = getDefaultSearchDirs(env, platform);

  for (const dir of searchDirs) {
    for (const name of names) {
      for (const variant of withPlatformExtensions(name, platform)) {
        const candidate = path.join(dir, variant);
        if (isExecutableFile(candidate, platform)) {
          return candidate;
        }
      }
    }
  }

  return undefined;
}
