import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import type * as vscode from "vscode";

const execFileAsync = promisify(execFile);

export interface TypesCacheDirs {
  v8: string;
  lite: string;
}

/**
 * Emits and caches `vjs types --profile <v8|lite>` declarations into the
 * extension's `globalStorageUri` so the bundled TypeScript Server Plugin
 * always has accurate `.d.ts` definitions matching the installed `vjs` binary.
 */
export async function syncVaelTypes(
  vjsBinary: string,
  storageDir: string,
  output: vscode.OutputChannel,
  force = false,
): Promise<TypesCacheDirs> {
  const baseDir = path.join(storageDir, "types");
  const dirs: TypesCacheDirs = {
    v8: path.join(baseDir, "v8"),
    lite: path.join(baseDir, "lite"),
  };

  for (const profile of ["v8", "lite"] as const) {
    const targetDir = dirs[profile];
    const sentinel = path.join(targetDir, "vjs.d.ts");
    if (!force && fs.existsSync(sentinel)) {
      continue;
    }
    fs.mkdirSync(targetDir, { recursive: true });
    try {
      const { stdout } = await execFileAsync(
        vjsBinary,
        ["types", "--profile", profile],
        { maxBuffer: 16 * 1024 * 1024, timeout: 15_000 },
      );
      if (stdout.trim().length > 0) {
        fs.writeFileSync(sentinel, stdout, "utf8");
        output.appendLine(
          `[types] Synced ${profile} declarations (${stdout.length} bytes) -> ${sentinel}`,
        );
      }
    } catch (err) {
      output.appendLine(
        `[types] Failed to emit ${profile} types via ${vjsBinary}: ${String(err)}`,
      );
    }
  }

  return dirs;
}
