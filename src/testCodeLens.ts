import * as vscode from "vscode";
import { isTestFilePath, parseTestFile } from "./core/testDiscovery";
import { WorkspaceConfigManager } from "./workspaceConfig";

/**
 * Provides inline `Run Test` CodeLens actions above `test(...)`, `Vael.test(...)`,
 * `describe(...)`, and `it(...)` declarations in VaelJS-enabled test files
 * (inspired by `deno.codeLens.test`).
 */
export class VaelTestCodeLensProvider implements vscode.CodeLensProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.onDidChangeEmitter.event;

  constructor(private readonly configManager: WorkspaceConfigManager) {}

  refresh(): void {
    this.onDidChangeEmitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (document.uri.scheme !== "file" || !isTestFilePath(document.uri.fsPath)) {
      return [];
    }
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder) {
      return [];
    }
    const settings = this.configManager.readFolderSettings(folder);
    if (!settings.codeLensTest || !settings.testingEnable) {
      return [];
    }
    if (!this.configManager.evaluateUri(document.uri).enabled) {
      return [];
    }

    const parsed = parseTestFile(document.getText());
    return parsed.cases.map((tc) => {
      const range = new vscode.Range(tc.line, 0, tc.line, 0);
      return new vscode.CodeLens(range, {
        title: tc.kind === "suite" ? "$(play) Run Suite" : "$(play) Run Test",
        command: "vaeljs.runTestAtLine",
        arguments: [document.uri, tc.name],
      });
    });
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
