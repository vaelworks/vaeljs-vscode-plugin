import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { resolveExecutable, resolveVaelBinary } from "./core/executable";
import {
  isTestFilePath,
  parseTestFile,
  parseTestRunnerOutput,
  TestFrameworkKind,
} from "./core/testDiscovery";
import { WorkspaceConfigManager } from "./workspaceConfig";

interface TestItemMeta {
  kind: "file" | "case";
  filePath: string;
  framework: TestFrameworkKind;
  caseName?: string;
}

export class VaelTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly meta = new WeakMap<vscode.TestItem, TestItemMeta>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly configManager: WorkspaceConfigManager,
    private readonly output: vscode.OutputChannel,
  ) {
    this.controller = vscode.tests.createTestController("vaeljs-tests", "VaelJS Tests");
    this.disposables.push(this.controller);

    this.controller.resolveHandler = async (item) => {
      if (!item) {
        await this.discoverAllWorkspaceTests();
      } else if (item.uri) {
        await this.updateFileItem(item.uri);
      }
    };

    this.controller.createRunProfile(
      "Run VaelJS / Node Tests",
      vscode.TestRunProfileKind.Run,
      (request, token) => this.runHandler(request, token),
      true,
    );

    const watcher = vscode.workspace.createFileSystemWatcher(
      "**/*test.{vts,vjs,ts,tsx,mts,js,jsx,mjs}",
    );
    this.disposables.push(
      watcher,
      watcher.onDidCreate((uri) => void this.updateFileItem(uri)),
      watcher.onDidChange((uri) => void this.updateFileItem(uri)),
      watcher.onDidDelete((uri) => this.controller.items.delete(uri.toString())),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (isTestFilePath(doc.uri.fsPath)) {
          void this.updateFileItem(doc.uri);
        }
      }),
    );
  }

  async discoverAllWorkspaceTests(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    for (const folder of folders) {
      const settings = this.configManager.readFolderSettings(folder);
      if (!settings.testingEnable || !this.configManager.isFolderPotentiallyEnabled(folder)) {
        continue;
      }
      const pattern = new vscode.RelativePattern(
        folder,
        "**/*test.{vts,vjs,ts,tsx,mts,js,jsx,mjs}",
      );
      const uris = await vscode.workspace.findFiles(
        pattern,
        "**/{node_modules,.git,dist,dist-test,target}/**",
      );
      for (const uri of uris) {
        if (isTestFilePath(uri.fsPath)) {
          await this.updateFileItem(uri);
        }
      }
    }
  }

  private async updateFileItem(uri: vscode.Uri): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return;
    }
    const settings = this.configManager.readFolderSettings(folder);
    if (!settings.testingEnable || !this.configManager.evaluateUri(uri).enabled) {
      this.controller.items.delete(uri.toString());
      return;
    }

    let source: string;
    try {
      source = fs.readFileSync(uri.fsPath, "utf8");
    } catch {
      this.controller.items.delete(uri.toString());
      return;
    }

    const parsed = parseTestFile(source);
    const id = uri.toString();
    const relLabel = path.relative(folder.uri.fsPath, uri.fsPath);
    const fileItem =
      this.controller.items.get(id) ??
      this.controller.createTestItem(id, relLabel, uri);
    fileItem.canResolveChildren = false;
    this.meta.set(fileItem, {
      kind: "file",
      filePath: uri.fsPath,
      framework: parsed.framework,
    });

    fileItem.children.replace(
      parsed.cases.map((tc) => {
        const caseId = `${id}::${tc.line}:${tc.name}`;
        const child = this.controller.createTestItem(caseId, tc.name, uri);
        child.range = new vscode.Range(tc.line, 0, tc.line, 120);
        this.meta.set(child, {
          kind: "case",
          filePath: uri.fsPath,
          framework: parsed.framework,
          caseName: tc.name,
        });
        return child;
      }),
    );

    this.controller.items.add(fileItem);
  }

  async runTestCase(uri: vscode.Uri, caseName: string): Promise<void> {
    await this.updateFileItem(uri);
    const fileItem = this.controller.items.get(uri.toString());
    if (!fileItem) {
      return;
    }
    let matched: vscode.TestItem | undefined;
    fileItem.children.forEach((child) => {
      if (!matched && child.label === caseName) {
        matched = child;
      }
    });
    const target = matched ?? fileItem;
    const request = new vscode.TestRunRequest([target]);
    const cts = new vscode.CancellationTokenSource();
    try {
      await this.runHandler(request, cts.token);
    } finally {
      cts.dispose();
    }
  }

  private async runHandler(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
  ): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      vscode.window.showWarningMessage(
        "VaelJS test execution is disabled in untrusted workspaces.",
      );
      return;
    }

    const run = this.controller.createTestRun(request);
    try {
      const queue: vscode.TestItem[] = [];
      if (request.include) {
        queue.push(...request.include);
      } else {
        this.controller.items.forEach((item) => queue.push(item));
      }

      const excluded = new Set(request.exclude ?? []);

      for (const item of queue) {
        if (token.isCancellationRequested) {
          break;
        }
        if (excluded.has(item)) {
          continue;
        }
        await this.executeItem(item, run, token);
      }
    } finally {
      run.end();
    }
  }

  private async executeItem(
    item: vscode.TestItem,
    run: vscode.TestRun,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const info = this.meta.get(item);
    if (!info || !item.uri) {
      return;
    }
    const folder = vscode.workspace.getWorkspaceFolder(item.uri);
    if (!folder) {
      return;
    }
    const settings = this.configManager.readFolderSettings(folder);

    const useNodeRunner =
      settings.testingRunner === "node" ||
      (settings.testingRunner === "auto" && info.framework === "node");

    let command: string | undefined;
    let args: string[];

    if (useNodeRunner) {
      command = resolveExecutable({
        names: ["node"],
        workspaceRoot: folder.uri.fsPath,
      });
      args = ["--test"];
      if (info.caseName) {
        args.push("--test-name-pattern", info.caseName);
      }
      args.push(info.filePath);
    } else {
      const profile = this.configManager.resolveProfileForUri(item.uri);
      const runtime = profile.extends === "lite" ? "lite" : "v8";
      command = resolveVaelBinary({
        runtime,
        profileExecutablePath: profile.executablePath,
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      });
      args = ["test"];
      if (settings.testingAllowRemote) {
        args.push("--allow-remote");
      }
      if (settings.explicitConfig) {
        args.push("--config", settings.explicitConfig);
      }
      if (settings.testingArgs.length > 0) {
        args.push(...settings.testingArgs);
      }
      if (info.caseName) {
        args.push("--filter", info.caseName);
      }
      args.push(info.filePath);
    }

    if (!command) {
      run.errored(
        item,
        new vscode.TestMessage(
          useNodeRunner
            ? "Could not find `node` executable on PATH."
            : "Could not find `vjs` executable. Set `vaeljs.executablePath` or install VaelJS.",
        ),
      );
      return;
    }

    run.started(item);
    const startMs = Date.now();
    const { exitCode, combinedOutput } = await this.spawnTestProcess(
      command,
      args,
      folder.uri.fsPath,
      run,
      token,
    );
    const duration = Date.now() - startMs;

    if (token.isCancellationRequested) {
      run.skipped(item);
      return;
    }

    const outcomes = parseTestRunnerOutput(combinedOutput);
    if (info.kind === "file" && item.children.size > 0 && outcomes.length > 0) {
      const outcomeByName = new Map(outcomes.map((o) => [o.name, o]));
      item.children.forEach((child) => {
        const outcome = outcomeByName.get(child.label);
        if (!outcome) {
          return;
        }
        if (outcome.status === "passed") {
          run.passed(child, outcome.durationMs);
        } else if (outcome.status === "skipped") {
          run.skipped(child);
        } else {
          run.failed(child, new vscode.TestMessage(outcome.message ?? combinedOutput));
        }
      });
    }

    if (exitCode === 0) {
      run.passed(item, duration);
    } else {
      run.failed(
        item,
        new vscode.TestMessage(combinedOutput.trim() || `Exited with code ${exitCode}`),
        duration,
      );
    }
  }

  private spawnTestProcess(
    command: string,
    args: string[],
    cwd: string,
    run: vscode.TestRun,
    token: vscode.CancellationToken,
  ): Promise<{ exitCode: number; combinedOutput: string }> {
    return new Promise((resolve) => {
      this.output.appendLine(`[test] ${command} ${args.join(" ")}`);
      const child = spawn(command, args, { cwd, env: process.env });
      let combined = "";

      const onData = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        combined += text;
        run.appendOutput(text.replace(/\r?\n/g, "\r\n"));
      };

      child.stdout.on("data", onData);
      child.stderr.on("data", onData);

      const cancelSub = token.onCancellationRequested(() => {
        child.kill();
      });

      child.on("close", (code) => {
        cancelSub.dispose();
        resolve({ exitCode: code ?? 1, combinedOutput: combined });
      });

      child.on("error", (err) => {
        cancelSub.dispose();
        resolve({ exitCode: 1, combinedOutput: String(err) });
      });
    });
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
