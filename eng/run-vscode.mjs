import { spawn, spawnSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

let binary = process.env.VSCODE_BIN || "";
const extraArgs = [];

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--insiders") {
    binary = "code-insiders";
  } else if (arg === "--codium") {
    binary = "codium";
  } else if (arg === "--bin" && args[i + 1]) {
    binary = args[++i];
  } else {
    extraArgs.push(arg);
  }
}

function findCodeBinary() {
  if (binary) return binary;
  const candidates = ["code", "code-insiders", "codium"];
  const checkCmd = process.platform === "win32" ? "where" : "which";
  for (const candidate of candidates) {
    const res = spawnSync(checkCmd, [candidate], { stdio: "ignore" });
    if (res.status === 0) {
      return candidate;
    }
  }
  return undefined;
}

const codeBin = findCodeBinary();
if (!codeBin) {
  console.error(
    "Could not find `code`, `code-insiders`, or `codium` on PATH. Pass `--bin <path>` or set `VSCODE_BIN`.",
  );
  process.exit(1);
}

const vscodeArgs = [`--extensionDevelopmentPath=${repoRoot}`, ...extraArgs];
console.log(`Launching: ${codeBin} ${vscodeArgs.join(" ")}`);

const child = spawn(codeBin, vscodeArgs, {
  cwd: repoRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
