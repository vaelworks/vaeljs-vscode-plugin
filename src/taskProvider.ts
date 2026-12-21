import * as path from "node:path";
import * as vscode from "vscode";
import { resolveVaelBinary } from "./core/executable";
import { WorkspaceConfigManager } from "./workspaceConfig";

export interface VaelJsTaskDefinition extends vscode.TaskDefinition {
  type: "vaeljs";
  task: string;
  args?: string[];
  config?: string;
  cwd?: string;
}

export class VaelTaskProvider implements vscode.TaskProvider {
  static readonly type = "vaeljs";

  constructor(private readonly configManager: WorkspaceConfigManager) {}

  async provideTasks(): Promise<vscode.Task[]> {
    if (!vscode.workspace.isTrusted) {
      return [];
    }

    const folders = vscode.workspace.workspaceFolders ?? [];
    const tasks: vscode.Task[] = [];

    for (const folder of folders) {
      const settings = this.configManager.readFolderSettings(folder);
      const manifest = settings.rootManifest;
      if (!manifest) {
        continue;
      }

      for (const taskDef of Object.values(manifest.manifest.tasks)) {
        const def: VaelJsTaskDefinition = {
          type: "vaeljs",
          task: taskDef.name,
          config: settings.explicitConfig || undefined,
        };
        const vsTask = this.createTask(folder, def, taskDef.description ?? taskDef.command);
        if (vsTask) {
          tasks.push(vsTask);
        }
      }
    }

    return tasks;
  }

  resolveTask(task: vscode.Task): vscode.Task | undefined {
    const def = task.definition as Partial<VaelJsTaskDefinition>;
    if (def.type !== "vaeljs" || !def.task) {
      return undefined;
    }
    const folder =
      task.scope && typeof task.scope === "object" && "uri" in task.scope
        ? (task.scope as vscode.WorkspaceFolder)
        : vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      return undefined;
    }
    return this.createTask(folder, def as VaelJsTaskDefinition, task.detail);
  }

  private createTask(
    folder: vscode.WorkspaceFolder,
    def: VaelJsTaskDefinition,
    detail?: string,
  ): vscode.Task | undefined {
    const settings = this.configManager.readFolderSettings(folder);
    const defaultProfile = this.configManager.profiles.get(settings.defaultProfileId);
    const runtime = defaultProfile?.extends === "lite" ? "lite" : "v8";
    const vjs =
      resolveVaelBinary({
        runtime,
        profileExecutablePath: defaultProfile?.executablePath,
        vjsPath: settings.vjsPath,
        vjsLitePath: settings.vjsLitePath,
        fallbackExecutablePath: settings.executablePath,
        workspaceRoot: folder.uri.fsPath,
      }) ?? (runtime === "lite" ? "vjs-lite" : "vjs");

    const args: string[] = ["tasks"];
    if (def.config) {
      args.push("--config", def.config);
    }
    args.push("run", def.task);
    if (def.args && def.args.length > 0) {
      args.push(...def.args);
    }

    const cwd = def.cwd
      ? path.isAbsolute(def.cwd)
        ? def.cwd
        : path.resolve(folder.uri.fsPath, def.cwd)
      : folder.uri.fsPath;

    const execution = new vscode.ProcessExecution(vjs, args, { cwd });
    const vsTask = new vscode.Task(
      def,
      folder,
      def.task,
      "vaeljs",
      execution,
      ["$tsc"],
    );
    if (detail) {
      vsTask.detail = detail;
    }
    return vsTask;
  }
}
