import * as vscode from "vscode";
import { resolveVaelBinary } from "./core/executable";
import { resolveDefaultRemoteCacheDir } from "./core/remoteCache";
import { VaelLspManager } from "./lspClient";
import { WorkspaceConfigManager } from "./workspaceConfig";

export const VAEL_VIRTUAL_SCHEME = "vaeljs";
export const VAEL_STATUS_URI = vscode.Uri.parse(`${VAEL_VIRTUAL_SCHEME}:/status.md`);

/**
 * Read-only virtual document provider (`vaeljs:/status.md`), inspired by
 * `vscode_deno`'s `Deno: Language Server Status` page.
 */
export class VaelStatusContentProvider implements vscode.TextDocumentContentProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(
    private readonly configManager: WorkspaceConfigManager,
    private readonly lspManager: VaelLspManager,
  ) {}

  refresh(): void {
    this.onDidChangeEmitter.fire(VAEL_STATUS_URI);
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    if (uri.path !== "/status.md") {
      return `# VaelJS\n\nUnknown virtual document: \`${uri.toString()}\`\n`;
    }

    const lines: string[] = [
      "# VaelJS Status",
      "",
      `- **Workspace Trusted**: ${vscode.workspace.isTrusted ? "yes" : "no"}`,
      `- **Default Remote Cache**: \`${resolveDefaultRemoteCacheDir() ?? "(none)"}\``,
      "",
      "## Workspace Folders",
      "",
    ];

    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      lines.push("_No workspace folders open._", "");
    }

    for (const folder of folders) {
      const settings = this.configManager.readFolderSettings(folder);
      const profile =
        this.configManager.profiles.get(settings.defaultProfileId) ??
        this.configManager.profiles.get("v8");
      const vjsBin = resolveVaelBinary({
        runtime: "v8",
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      });
      const vjsLiteBin = resolveVaelBinary({
        runtime: "lite",
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      });

      lines.push(
        `### ${folder.name} (\`${folder.uri.fsPath}\`)`,
        "",
        `- **Enabled**: \`${String(settings.enable)}\` (potentially active: ${this.configManager.isFolderPotentiallyEnabled(folder) ? "yes" : "no"})`,
        `- **Manifest**: ${settings.rootManifest ? `\`${settings.rootManifest.path}\`` : "_none detected_"}`,
        `- **enablePaths**: ${settings.enablePaths.length > 0 ? settings.enablePaths.map((p) => `\`${p}\``).join(", ") : "_none_"}`,
        `- **disablePaths**: ${settings.disablePaths.length > 0 ? settings.disablePaths.map((p) => `\`${p}\``).join(", ") : "_none_"}`,
        `- **Default Profile**: \`${profile?.id ?? settings.defaultProfileId}\` (extends: \`${profile?.extends ?? "v8"}\`)`,
        `- **vjs (V8) Binary**: ${vjsBin ? `\`${vjsBin}\`` : "_not found_"}`,
        `- **vjs-lite (QuickJS) Binary**: ${vjsLiteBin ? `\`${vjsLiteBin}\`` : "_not found_"}`,
        `- **LSP Running**: ${this.lspManager.isRunningForFolder(folder) ? "yes" : "no"}`,
        `- **Test Runner Strategy**: \`${settings.testingRunner}\``,
        "",
      );
    }

    lines.push("## Registered Runtime Profiles", "");
    for (const p of this.configManager.profiles.list()) {
      lines.push(
        `- **${p.label ?? p.id}** (\`${p.id}\`) — extends: \`${p.extends ?? "v8"}\`, source: \`${p.source ?? "extension"}\`${p.paths?.length ? `, paths: ${p.paths.map((x) => `\`${x}\``).join(", ")}` : ""}`,
      );
    }
    lines.push("");

    return lines.join("\n");
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
