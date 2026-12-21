import * as path from "node:path";
import * as vscode from "vscode";
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
} from "vscode-languageclient/node";
import { resolveExecutable, resolveVaelBinary } from "./core/executable";
import { WorkspaceConfigManager } from "./workspaceConfig";

export class VaelLspManager implements vscode.Disposable {
  private readonly clients = new Map<string, LanguageClient>();

  constructor(
    private readonly configManager: WorkspaceConfigManager,
    private readonly output: vscode.OutputChannel,
  ) {}

  async syncAll(): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      this.output.appendLine("[lsp] Workspace is untrusted; skipping LSP startup.");
      await this.stopAll();
      return;
    }

    const folders = vscode.workspace.workspaceFolders ?? [];
    const activeKeys = new Set<string>();

    for (const folder of folders) {
      const key = folder.uri.toString();
      const settings = this.configManager.readFolderSettings(folder);
      const shouldRun =
        settings.lspEnable && this.configManager.isFolderPotentiallyEnabled(folder);

      if (!shouldRun) {
        await this.stopFolder(key);
        continue;
      }

      activeKeys.add(key);
      if (!this.clients.has(key)) {
        await this.startFolder(folder);
      }
    }

    for (const existingKey of Array.from(this.clients.keys())) {
      if (!activeKeys.has(existingKey)) {
        await this.stopFolder(existingKey);
      }
    }
  }

  async restartAll(): Promise<void> {
    await this.stopAll();
    await this.syncAll();
  }

  isRunningForFolder(folder: vscode.WorkspaceFolder): boolean {
    return this.clients.has(folder.uri.toString());
  }

  private async startFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = folder.uri.toString();
    const settings = this.configManager.readFolderSettings(folder);
    const defaultProfile =
      this.configManager.profiles.get(settings.defaultProfileId) ??
      this.configManager.profiles.get("v8");

    let command: string | undefined;
    let args: string[];

    if (defaultProfile?.lspCommand && defaultProfile.lspCommand.length > 0) {
      command = resolveExecutable({
        configuredPath: defaultProfile.lspCommand[0],
        names: [defaultProfile.lspCommand[0]],
        workspaceRoot: folder.uri.fsPath,
      });
      args = defaultProfile.lspCommand.slice(1);
    } else {
      const runtime = defaultProfile?.extends === "lite" ? "lite" : "v8";
      command = resolveVaelBinary({
        runtime,
        profileExecutablePath: defaultProfile?.executablePath,
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      });

      args = ["lsp", "--stdio", "--project", folder.uri.fsPath, "--profile", runtime];
      if (settings.explicitConfig) {
        const cfgPath = path.isAbsolute(settings.explicitConfig)
          ? settings.explicitConfig
          : path.resolve(folder.uri.fsPath, settings.explicitConfig);
        args.push("--config", cfgPath);
      }
      if (!settings.nodeCompat || defaultProfile?.nodeCompat === false) {
        args.push("--no-node-compat");
      }
    }

    if (!command) {
      this.output.appendLine(
        `[lsp] Could not locate VaelJS executable for folder '${folder.name}'. Set vaeljs.executablePath or install vjs on PATH.`,
      );
      return;
    }

    const serverOptions: ServerOptions = {
      command,
      args,
      options: { cwd: folder.uri.fsPath },
    };

    const isUriEnabled = (uri: vscode.Uri): boolean => {
      return this.configManager.evaluateUri(uri).enabled;
    };

    const clientOptions: LanguageClientOptions = {
      workspaceFolder: folder,
      outputChannel: this.output,
      documentSelector: [
        { scheme: "file", language: "typescript", pattern: `${folder.uri.fsPath}/**/*` },
        { scheme: "file", language: "typescriptreact", pattern: `${folder.uri.fsPath}/**/*` },
        { scheme: "file", language: "javascript", pattern: `${folder.uri.fsPath}/**/*` },
        { scheme: "file", language: "javascriptreact", pattern: `${folder.uri.fsPath}/**/*` },
      ],
      middleware: {
        didOpen: (doc, next) => {
          if (!isUriEnabled(doc.uri)) {
            return Promise.resolve();
          }
          return next(doc);
        },
        didChange: (event, next) => {
          if (!isUriEnabled(event.document.uri)) {
            return Promise.resolve();
          }
          return next(event);
        },
        didSave: (doc, next) => {
          if (!isUriEnabled(doc.uri)) {
            return Promise.resolve();
          }
          return next(doc);
        },
        didClose: (doc, next) => {
          if (!isUriEnabled(doc.uri)) {
            return Promise.resolve();
          }
          return next(doc);
        },
        provideHover: (doc, pos, token, next) => {
          if (!isUriEnabled(doc.uri)) {
            return undefined;
          }
          return next(doc, pos, token);
        },
        provideCompletionItem: (doc, pos, ctx, token, next) => {
          if (!isUriEnabled(doc.uri)) {
            return undefined;
          }
          return next(doc, pos, ctx, token);
        },
        provideDefinition: (doc, pos, token, next) => {
          if (!isUriEnabled(doc.uri)) {
            return undefined;
          }
          return next(doc, pos, token);
        },
      },
    };

    const client = new LanguageClient(
      `vaeljs-${folder.name}`,
      `VaelJS Language Server (${folder.name})`,
      serverOptions,
      clientOptions,
    );

    this.clients.set(key, client);
    this.output.appendLine(
      `[lsp] Starting (${folder.name}): ${command} ${args.join(" ")}`,
    );
    try {
      await client.start();
    } catch (err) {
      this.clients.delete(key);
      this.output.appendLine(`[lsp] Failed to start (${folder.name}): ${String(err)}`);
    }
  }

  private async stopFolder(key: string): Promise<void> {
    const client = this.clients.get(key);
    if (!client) {
      return;
    }
    this.clients.delete(key);
    try {
      await client.stop();
    } catch {
      // ignore shutdown error
    }
  }

  async stopAll(): Promise<void> {
    const keys = Array.from(this.clients.keys());
    await Promise.all(keys.map((k) => this.stopFolder(k)));
  }

  dispose(): void {
    void this.stopAll();
  }
}
