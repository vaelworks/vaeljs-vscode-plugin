import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { VaelExtensionApi } from "./api";
import { resolveVaelBinary } from "./core/executable";
import { isManifestFilename } from "./core/manifest";
import { ProfileRegistry, VaelRuntimeProfile } from "./core/profiles";
import { VaelLspManager } from "./lspClient";
import {
  VAEL_STATUS_URI,
  VAEL_VIRTUAL_SCHEME,
  VaelStatusContentProvider,
} from "./statusProvider";
import { VaelTaskProvider } from "./taskProvider";
import { VaelTestCodeLensProvider } from "./testCodeLens";
import { VaelTestController } from "./testController";
import type { TsPluginConfig, TsPluginWorkspaceConfig } from "./ts-plugin/resolver";
import { syncVaelTypes, TypesCacheDirs } from "./typesSync";
import { WorkspaceConfigManager } from "./workspaceConfig";

const execFileAsync = promisify(execFile);

const TS_EXTENSION_ID = "vscode.typescript-language-features";
const TS_PLUGIN_ID = "@vaelworks/ts-vaeljs-plugin";

export async function activate(
  context: vscode.ExtensionContext,
): Promise<VaelExtensionApi> {
  const output = vscode.window.createOutputChannel("VaelJS");
  context.subscriptions.push(output);

  const profileRegistry = new ProfileRegistry();
  const configManager = new WorkspaceConfigManager(profileRegistry);
  const profilesChangedEmitter = new vscode.EventEmitter<void>();
  context.subscriptions.push(profilesChangedEmitter);

  const lspManager = new VaelLspManager(configManager, output);
  const taskProvider = new VaelTaskProvider(configManager);
  const testController = new VaelTestController(configManager, output);
  const statusProvider = new VaelStatusContentProvider(configManager, lspManager);
  const testCodeLens = new VaelTestCodeLensProvider(configManager);
  context.subscriptions.push(
    lspManager,
    testController,
    statusProvider,
    testCodeLens,
    vscode.tasks.registerTaskProvider(VaelTaskProvider.type, taskProvider),
    vscode.workspace.registerTextDocumentContentProvider(
      VAEL_VIRTUAL_SCHEME,
      statusProvider,
    ),
    vscode.languages.registerCodeLensProvider(
      [
        { scheme: "file", language: "typescript" },
        { scheme: "file", language: "typescriptreact" },
        { scheme: "file", language: "javascript" },
        { scheme: "file", language: "javascriptreact" },
      ],
      testCodeLens,
    ),
  );

  // Status bar indicator showing active VaelJS state + profile for current editor
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBar.command = "vaeljs.showProfiles";
  context.subscriptions.push(statusBar);

  let typesDirs: TypesCacheDirs | undefined;

  async function refreshTypes(force = false): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      return;
    }
    const firstFolder = vscode.workspace.workspaceFolders?.[0];
    const folderSettings = firstFolder
      ? configManager.readFolderSettings(firstFolder)
      : undefined;
    const cfg = vscode.workspace.getConfiguration("vaeljs");
    const vjs = resolveVaelBinary({
      runtime: "v8",
      vjsPath: folderSettings?.vjsPath ?? cfg.get<string>("vjsPath", ""),
      vjsLitePath: folderSettings?.vjsLitePath ?? cfg.get<string>("vjsLitePath", ""),
      fallbackExecutablePath:
        folderSettings?.executablePath ?? cfg.get<string>("executablePath", ""),
      workspaceRoot: firstFolder?.uri.fsPath,
    });
    if (!vjs) {
      return;
    }
    typesDirs = await syncVaelTypes(
      vjs,
      context.globalStorageUri.fsPath,
      output,
      force,
    );
  }

  async function syncTsPlugin(): Promise<void> {
    const tsExt = vscode.extensions.getExtension(TS_EXTENSION_ID);
    if (!tsExt) {
      return;
    }
    if (!tsExt.isActive) {
      await tsExt.activate();
    }
    const tsApi = tsExt.exports?.getAPI?.(0);
    if (!tsApi?.configurePlugin) {
      return;
    }

    const folders = vscode.workspace.workspaceFolders ?? [];
    const workspaces: TsPluginWorkspaceConfig[] = [];
    let anyEnabled = false;

    for (const folder of folders) {
      const settings = configManager.readFolderSettings(folder);
      if (settings.tsPluginEnable) {
        anyEnabled = true;
      }
      workspaces.push({
        workspaceRoot: folder.uri.fsPath,
        enable: settings.enable,
        enablePaths: settings.enablePaths,
        disablePaths: settings.disablePaths,
        hasManifest: settings.hasManifest,
        defaultProfileId: settings.defaultProfileId,
        nodeCompat: settings.nodeCompat,
        typesDirs: typesDirs ? { v8: typesDirs.v8, lite: typesDirs.lite } : {},
        remoteCacheDir: settings.remoteCacheDir || undefined,
        imports: settings.rootManifest?.manifest.imports ?? {},
        manifestDir: settings.rootManifest?.dir,
      });
    }

    const payload: TsPluginConfig = {
      enabled: anyEnabled,
      workspaces,
      profiles: profileRegistry.list(),
    };
    tsApi.configurePlugin(TS_PLUGIN_ID, payload);
  }

  function updateStatusBar(editor?: vscode.TextEditor): void {
    const active = editor ?? vscode.window.activeTextEditor;
    if (!active || active.document.uri.scheme !== "file") {
      statusBar.hide();
      return;
    }
    const result = configManager.evaluateUri(active.document.uri);
    if (!result.enabled) {
      statusBar.hide();
      return;
    }
    const profile = configManager.resolveProfileForUri(active.document.uri);
    statusBar.text = `$(zap) VaelJS (${profile.label ?? profile.id})`;
    statusBar.tooltip = `VaelJS enabled (${result.reason}) — Profile: ${profile.id}`;
    statusBar.show();
  }

  async function syncEverything(): Promise<void> {
    configManager.syncSettingsProfiles();
    await refreshTypes(false);
    await Promise.all([
      lspManager.syncAll(),
      syncTsPlugin(),
      testController.discoverAllWorkspaceTests(),
    ]);
    statusProvider.refresh();
    testCodeLens.refresh();
    updateStatusBar();
  }

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand("vaeljs.initializeWorkspace", async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage("Open a workspace folder first.");
        return;
      }
      const cfg = vscode.workspace.getConfiguration("vaeljs", folder.uri);
      await cfg.update("enable", true, vscode.ConfigurationTarget.WorkspaceFolder);
      vscode.window.showInformationMessage(
        `VaelJS enabled for workspace folder '${folder.name}'.`,
      );
      await syncEverything();
    }),

    vscode.commands.registerCommand("vaeljs.enablePath", async () => {
      const uri = vscode.window.activeTextEditor?.document.uri;
      if (!uri) {
        return;
      }
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder) {
        return;
      }
      const relDir =
        path.relative(folder.uri.fsPath, path.dirname(uri.fsPath)).replace(/\\/g, "/") || ".";
      const cfg = vscode.workspace.getConfiguration("vaeljs", folder.uri);
      const enablePaths = new Set(cfg.get<string[]>("enablePaths", []));
      const disablePaths = cfg
        .get<string[]>("disablePaths", [])
        .filter((p) => p !== relDir);
      enablePaths.add(relDir);
      await cfg.update(
        "enablePaths",
        Array.from(enablePaths),
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
      await cfg.update(
        "disablePaths",
        disablePaths,
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
      await syncEverything();
    }),

    vscode.commands.registerCommand("vaeljs.disablePath", async () => {
      const uri = vscode.window.activeTextEditor?.document.uri;
      if (!uri) {
        return;
      }
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder) {
        return;
      }
      const relDir =
        path.relative(folder.uri.fsPath, path.dirname(uri.fsPath)).replace(/\\/g, "/") || ".";
      const cfg = vscode.workspace.getConfiguration("vaeljs", folder.uri);
      const disablePaths = new Set(cfg.get<string[]>("disablePaths", []));
      disablePaths.add(relDir);
      await cfg.update(
        "disablePaths",
        Array.from(disablePaths),
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
      await syncEverything();
    }),

    vscode.commands.registerCommand("vaeljs.restartLsp", async () => {
      await lspManager.restartAll();
      await syncTsPlugin();
      vscode.window.showInformationMessage("VaelJS language server restarted.");
    }),

    vscode.commands.registerCommand("vaeljs.refreshTypes", async () => {
      await refreshTypes(true);
      await syncTsPlugin();
      vscode.window.showInformationMessage("VaelJS type declarations refreshed.");
    }),

    vscode.commands.registerCommand("vaeljs.runTask", async () => {
      const tasks = await taskProvider.provideTasks();
      if (tasks.length === 0) {
        vscode.window.showInformationMessage(
          "No VaelJS tasks found in vael.jsonc / vael.json / vaeljs.jsonc.",
        );
        return;
      }
      const picked = await vscode.window.showQuickPick(
        tasks.map((t) => ({ label: t.name, description: t.detail, task: t })),
        { placeHolder: "Select a VaelJS task to run" },
      );
      if (picked) {
        await vscode.tasks.executeTask(picked.task);
      }
    }),

    vscode.commands.registerCommand("vaeljs.cacheDependencies", async () => {
      if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage(
          "Caching VaelJS dependencies is disabled in untrusted workspaces.",
        );
        return;
      }
      const activeUri = vscode.window.activeTextEditor?.document.uri;
      const folder =
        (activeUri && vscode.workspace.getWorkspaceFolder(activeUri)) ??
        vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage("Open a workspace folder first.");
        return;
      }
      const settings = configManager.readFolderSettings(folder);
      const profile =
        configManager.profiles.get(settings.defaultProfileId) ??
        configManager.profiles.get("v8");
      const runtime = profile?.extends === "lite" ? "lite" : "v8";
      const vjs = resolveVaelBinary({
        runtime,
        profileExecutablePath: profile?.executablePath,
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      });
      if (!vjs) {
        vscode.window.showErrorMessage(
          "Could not locate `vjs` / `vjs-lite`. Configure `vaeljs.vjsPath` or `vaeljs.vjsLitePath`.",
        );
        return;
      }
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "VaelJS: Caching dependencies (`vjs install`)...",
          cancellable: false,
        },
        async () => {
          try {
            const args = ["install"];
            if (settings.explicitConfig) {
              args.push("--config", settings.explicitConfig);
            }
            const { stdout, stderr } = await execFileAsync(vjs, args, {
              cwd: folder.uri.fsPath,
              timeout: 120_000,
            });
            if (stdout) output.appendLine(stdout);
            if (stderr) output.appendLine(stderr);
            await refreshTypes(true);
            await syncTsPlugin();
            vscode.window.showInformationMessage("VaelJS dependencies cached.");
          } catch (err) {
            output.appendLine(`[cache] Failed: ${String(err)}`);
            vscode.window.showErrorMessage(
              `VaelJS cache failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        },
      );
    }),

    vscode.commands.registerCommand("vaeljs.status", async () => {
      statusProvider.refresh();
      const doc = await vscode.workspace.openTextDocument(VAEL_STATUS_URI);
      await vscode.window.showTextDocument(doc, { preview: true });
    }),

    vscode.commands.registerCommand(
      "vaeljs.runTestAtLine",
      async (uri?: vscode.Uri, caseName?: string) => {
        if (!uri || !caseName) {
          return;
        }
        await testController.runTestCase(uri, caseName);
      },
    ),

    vscode.commands.registerCommand("vaeljs.showProfiles", async () => {
      const items = profileRegistry.list().map((p) => ({
        label: p.label ?? p.id,
        description: `id: ${p.id} | extends: ${p.extends ?? "v8"} | source: ${p.source ?? "extension"}`,
        detail: p.paths?.length ? `paths: ${p.paths.join(", ")}` : undefined,
      }));
      await vscode.window.showQuickPick(items, {
        placeHolder: "Registered VaelJS Runtime Profiles",
      });
    }),
  );

  // React to config, manifest, workspace, and trust changes
  const manifestWatcher = vscode.workspace.createFileSystemWatcher(
    "**/{vael,vaeljs}.{jsonc,json}",
  );
  context.subscriptions.push(
    manifestWatcher,
    manifestWatcher.onDidCreate(() => void syncEverything()),
    manifestWatcher.onDidChange(() => void syncEverything()),
    manifestWatcher.onDidDelete(() => void syncEverything()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("vaeljs")) {
        void syncEverything();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void syncEverything()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => void syncEverything()),
    vscode.window.onDidChangeActiveTextEditor((editor) => updateStatusBar(editor)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (isManifestFilename(doc.uri.fsPath)) {
        void syncEverything();
      }
    }),
  );

  const unsubProfiles = profileRegistry.onDidChange(() => {
    profilesChangedEmitter.fire();
    void syncTsPlugin();
    updateStatusBar();
  });
  context.subscriptions.push({ dispose: unsubProfiles });

  await syncEverything();

  const api: VaelExtensionApi = {
    apiVersion: 1,
    registerProfile(profile: VaelRuntimeProfile): vscode.Disposable {
      const disposeFn = profileRegistry.register({
        ...profile,
        source: profile.source ?? "extension",
      });
      void syncEverything();
      return new vscode.Disposable(() => {
        disposeFn();
        void syncEverything();
      });
    },
    getProfiles(): VaelRuntimeProfile[] {
      return profileRegistry.list();
    },
    isPathEnabled(uri: vscode.Uri) {
      return configManager.evaluateUri(uri);
    },
    getProfileForUri(uri: vscode.Uri) {
      return configManager.resolveProfileForUri(uri);
    },
    onDidChangeProfiles: profilesChangedEmitter.event,
  };

  return api;
}

export function deactivate(): void {
  // Disposables handle teardown cleanly.
}
