import * as path from "node:path";
import * as vscode from "vscode";
import {
  discoverManifest,
  DiscoveredManifest,
  findManifestInDir,
} from "./core/manifest";
import {
  evaluatePathEnablement,
  PathEnablementResult,
} from "./core/pathEnablement";
import { ProfileRegistry, VaelRuntimeProfile } from "./core/profiles";

export type TestRunnerStrategy = "vjs" | "auto" | "node";

export interface FolderVaelSettings {
  folder: vscode.WorkspaceFolder;
  enable: boolean | null;
  enablePaths: string[];
  disablePaths: string[];
  vjsPath: string;
  vjsLitePath: string;
  executablePath: string;
  defaultProfileId: string;
  explicitConfig: string;
  nodeCompat: boolean;
  lspEnable: boolean;
  tsPluginEnable: boolean;
  remoteCacheDir: string;
  testingEnable: boolean;
  testingRunner: TestRunnerStrategy;
  testingAllowRemote: boolean;
  testingArgs: string[];
  codeLensTest: boolean;
  rootManifest?: DiscoveredManifest;
  hasManifest: boolean;
}

export class WorkspaceConfigManager {
  constructor(public readonly profiles: ProfileRegistry) {}

  readFolderSettings(folder: vscode.WorkspaceFolder): FolderVaelSettings {
    const cfg = vscode.workspace.getConfiguration("vaeljs", folder.uri);
    const enable = cfg.get<boolean | null>("enable", null);
    const enablePaths = cfg.get<string[]>("enablePaths", []);
    const disablePaths = cfg.get<string[]>("disablePaths", []);
    const vjsPath = cfg.get<string>("vjsPath", "");
    const vjsLitePath = cfg.get<string>("vjsLitePath", "");
    const executablePath = cfg.get<string>("executablePath", "");
    const defaultProfileId = cfg.get<string>("profile", "v8");
    const explicitConfig = cfg.get<string>("config", "");
    const nodeCompat = cfg.get<boolean>("nodeCompat", true);
    const lspEnable = cfg.get<boolean>("lsp.enable", true);
    const tsPluginEnable = cfg.get<boolean>("tsPlugin.enable", true);
    const remoteCacheDir = cfg.get<string>("remoteCacheDir", "");
    const testingEnable = cfg.get<boolean>("testing.enable", true);
    const testingRunner = cfg.get<TestRunnerStrategy>("testing.runner", "vjs");
    const testingAllowRemote = cfg.get<boolean>("testing.allowRemote", false);
    const testingArgs = cfg.get<string[]>("testing.args", []);
    const codeLensTest = cfg.get<boolean>("codeLens.test", true);

    const extraTriggers = this.profiles.allTriggerFiles();
    const rootManifest = explicitConfig
      ? discoverManifest(
          path.isAbsolute(explicitConfig)
            ? explicitConfig
            : path.resolve(folder.uri.fsPath, explicitConfig),
          folder.uri.fsPath,
          extraTriggers,
        )
      : discoverManifest(folder.uri.fsPath, folder.uri.fsPath, extraTriggers);

    const hasManifest =
      Boolean(rootManifest) ||
      Boolean(findManifestInDir(folder.uri.fsPath, extraTriggers));

    return {
      folder,
      enable,
      enablePaths,
      disablePaths,
      vjsPath,
      vjsLitePath,
      executablePath,
      defaultProfileId,
      explicitConfig,
      nodeCompat,
      lspEnable,
      tsPluginEnable,
      remoteCacheDir,
      testingEnable,
      testingRunner,
      testingAllowRemote,
      testingArgs,
      codeLensTest,
      rootManifest,
      hasManifest,
    };
  }

  syncSettingsProfiles(): void {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const collected: VaelRuntimeProfile[] = [];
    const seen = new Set<string>();

    // Global user profiles
    const rootProfiles = vscode.workspace
      .getConfiguration("vaeljs")
      .get<VaelRuntimeProfile[]>("profiles", []);
    for (const p of rootProfiles) {
      if (p?.id && !seen.has(p.id)) {
        seen.add(p.id);
        collected.push(p);
      }
    }

    // Folder-level profiles
    for (const folder of folders) {
      const folderProfiles = vscode.workspace
        .getConfiguration("vaeljs", folder.uri)
        .get<VaelRuntimeProfile[]>("profiles", []);
      for (const p of folderProfiles) {
        if (p?.id) {
          seen.add(p.id);
          collected.push(p);
        }
      }
    }

    this.profiles.setSettingsProfiles(collected);
  }

  evaluateUri(uri: vscode.Uri): PathEnablementResult {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return { enabled: false, reason: "disabled-default" };
    }
    const settings = this.readFolderSettings(folder);
    const extraTriggers = this.profiles.allTriggerFiles();
    const localManifest =
      settings.hasManifest ||
      Boolean(discoverManifest(uri.fsPath, folder.uri.fsPath, extraTriggers));

    return evaluatePathEnablement(folder.uri.fsPath, uri.fsPath, {
      enable: settings.enable,
      enablePaths: settings.enablePaths,
      disablePaths: settings.disablePaths,
      hasManifest: localManifest,
    });
  }

  resolveProfileForUri(uri: vscode.Uri): VaelRuntimeProfile {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return this.profiles.get("v8")!;
    }
    const settings = this.readFolderSettings(folder);
    return this.profiles.resolveForPath(
      folder.uri.fsPath,
      uri.fsPath,
      settings.defaultProfileId,
    );
  }

  isFolderPotentiallyEnabled(folder: vscode.WorkspaceFolder): boolean {
    const settings = this.readFolderSettings(folder);
    if (settings.enable === true) {
      return true;
    }
    if (settings.enablePaths.length > 0) {
      return true;
    }
    if (settings.enable === null && settings.hasManifest) {
      return true;
    }
    return false;
  }
}
