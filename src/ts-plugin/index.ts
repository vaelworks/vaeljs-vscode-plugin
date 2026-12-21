import * as fs from "node:fs";
import * as path from "node:path";
import type * as ts from "typescript/lib/tsserverlibrary";
import { evaluatePathEnablement } from "../core/pathEnablement";
import { ProfileRegistry } from "../core/profiles";
import {
  resolveVaelSpecifier,
  TsPluginConfig,
  TsPluginWorkspaceConfig,
} from "./resolver";

const TS_DIAG_CANNOT_FIND_MODULE = 2307;
const TS_DIAG_IMPORT_EXTENSION_NOT_ALLOWED = 5097;

function findWorkspaceForFile(
  fileName: string,
  workspaces: readonly TsPluginWorkspaceConfig[],
): TsPluginWorkspaceConfig | undefined {
  const resolved = path.resolve(fileName);
  let best: TsPluginWorkspaceConfig | undefined;
  for (const ws of workspaces) {
    const root = path.resolve(ws.workspaceRoot);
    const rel = path.relative(root, resolved);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      if (!best || root.length > best.workspaceRoot.length) {
        best = ws;
      }
    }
  }
  return best;
}

function init(modules: { typescript: typeof ts }): ts.server.PluginModule {
  const typescript = modules.typescript;
  let pluginConfig: TsPluginConfig = {
    enabled: true,
    workspaces: [],
    profiles: [],
  };
  const registry = new ProfileRegistry();

  function syncProfiles(): void {
    registry.setSettingsProfiles(pluginConfig.profiles);
  }

  function getEnabledContext(fileName: string) {
    if (!pluginConfig.enabled) {
      return undefined;
    }
    const workspace = findWorkspaceForFile(fileName, pluginConfig.workspaces);
    if (!workspace) {
      return undefined;
    }
    const check = evaluatePathEnablement(workspace.workspaceRoot, fileName, {
      enable: workspace.enable,
      enablePaths: workspace.enablePaths,
      disablePaths: workspace.disablePaths,
      hasManifest: workspace.hasManifest,
    });
    if (!check.enabled) {
      return undefined;
    }
    const profile = registry.resolveForPath(
      workspace.workspaceRoot,
      fileName,
      workspace.defaultProfileId,
    );
    return { workspace, profile };
  }

  function extensionFromPath(filePath: string): ts.Extension {
    const lower = filePath.toLowerCase();
    if (lower.endsWith(".d.ts")) return typescript.Extension.Dts;
    if (lower.endsWith(".tsx")) return typescript.Extension.Tsx;
    if (lower.endsWith(".ts") || lower.endsWith(".vts") || lower.endsWith(".mts")) {
      return typescript.Extension.Ts;
    }
    if (lower.endsWith(".jsx")) return typescript.Extension.Jsx;
    if (lower.endsWith(".mjs")) return typescript.Extension.Mjs;
    return typescript.Extension.Js;
  }

  function create(info: ts.server.PluginCreateInfo): ts.LanguageService {
    if (info.config) {
      pluginConfig = {
        enabled: info.config.enabled ?? true,
        workspaces: info.config.workspaces ?? [],
        profiles: info.config.profiles ?? [],
      };
      syncProfiles();
    }

    const blockedImportsByFile = new Map<
      string,
      Array<{ specifier: string; profileId: string }>
    >();

    // Patch module resolution on LanguageServiceHost
    const host = info.languageServiceHost;
    const origResolveLiterals = host.resolveModuleNameLiterals?.bind(host);

    if (origResolveLiterals) {
      host.resolveModuleNameLiterals = (
        moduleLiterals,
        containingFile,
        redirectedReference,
        options,
        containingSourceFile,
        reusedNames,
      ) => {
        const ctx = getEnabledContext(containingFile);
        const origResults = origResolveLiterals(
          moduleLiterals,
          containingFile,
          redirectedReference,
          options,
          containingSourceFile,
          reusedNames,
        );
        if (!ctx) {
          blockedImportsByFile.delete(containingFile);
          return origResults;
        }

        const blocked: Array<{ specifier: string; profileId: string }> = [];
        const patched = moduleLiterals.map((literal, idx) => {
          const specifier = literal.text;
          const resolved = resolveVaelSpecifier(
            specifier,
            containingFile,
            ctx.workspace,
            ctx.profile,
          );
          if (resolved.kind === "file") {
            return {
              resolvedModule: {
                resolvedFileName: resolved.filePath,
                extension: extensionFromPath(resolved.filePath),
                isExternalLibraryImport: resolved.isExternalLibraryImport,
              },
            };
          }
          if (resolved.kind === "blocked") {
            blocked.push({
              specifier: resolved.specifier,
              profileId: resolved.profileId,
            });
          }
          return origResults[idx];
        });

        if (blocked.length > 0) {
          blockedImportsByFile.set(containingFile, blocked);
        } else {
          blockedImportsByFile.delete(containingFile);
        }
        return patched;
      };
    }

    // Inject generated `vjs types` + profile extra `.d.ts` into script file names
    const origGetScriptFileNames = host.getScriptFileNames.bind(host);
    host.getScriptFileNames = () => {
      const files = new Set(origGetScriptFileNames());
      if (pluginConfig.enabled) {
        for (const ws of pluginConfig.workspaces) {
          for (const dir of Object.values(ws.typesDirs)) {
            const bundled = path.join(dir, "vjs.d.ts");
            if (fs.existsSync(bundled)) {
              files.add(bundled);
            }
            const idx = path.join(dir, "index.d.ts");
            if (fs.existsSync(idx)) {
              files.add(idx);
            }
          }
        }
        for (const profile of registry.list()) {
          for (const extra of profile.extraDtsFiles ?? []) {
            if (path.isAbsolute(extra) && fs.existsSync(extra)) {
              files.add(extra);
            }
          }
        }
      }
      return Array.from(files);
    };

    // Proxy LanguageService to filter VaelJS false-positive diagnostics and report profile blocks
    const proxy: ts.LanguageService = Object.create(null);
    for (const k of Object.keys(info.languageService) as Array<keyof ts.LanguageService>) {
      const fn = info.languageService[k];
      (proxy as unknown as Record<string, unknown>)[k] = (...args: unknown[]) =>
        (fn as (...a: unknown[]) => unknown).apply(info.languageService, args);
    }

    proxy.getSemanticDiagnostics = (fileName: string) => {
      const prior = info.languageService.getSemanticDiagnostics(fileName);
      const ctx = getEnabledContext(fileName);
      if (!ctx) {
        return prior;
      }

      const filtered = prior.filter((diag) => {
        if (diag.code === TS_DIAG_IMPORT_EXTENSION_NOT_ALLOWED) {
          return false;
        }
        if (diag.code === TS_DIAG_CANNOT_FIND_MODULE) {
          const msg = typescript.flattenDiagnosticMessageText(diag.messageText, "\n");
          if (
            msg.includes("'vael:") ||
            msg.includes('"vael:') ||
            msg.includes("'gh:") ||
            msg.includes('"gh:') ||
            msg.includes("'github:") ||
            msg.includes('"github:') ||
            msg.includes("'https://") ||
            msg.includes('"https://')
          ) {
            // Let `vjs lsp` (or our profile-blocked diagnostic below) own these specifiers
            return false;
          }
        }
        return true;
      });

      const blocked = blockedImportsByFile.get(fileName);
      if (blocked && blocked.length > 0) {
        const sourceFile = info.languageService.getProgram()?.getSourceFile(fileName);
        for (const item of blocked) {
          const start = sourceFile?.text.indexOf(item.specifier) ?? 0;
          filtered.push({
            file: sourceFile,
            start: start >= 0 ? start : 0,
            length: item.specifier.length,
            category: typescript.DiagnosticCategory.Error,
            code: 90001,
            source: "vaeljs-profile",
            messageText: `Module '${item.specifier}' is not enabled in VaelJS runtime profile '${item.profileId}'.`,
          });
        }
      }

      return filtered;
    };

    return proxy;
  }

  function onConfigurationChanged(newConfig: Partial<TsPluginConfig>): void {
    pluginConfig = {
      enabled: newConfig.enabled ?? pluginConfig.enabled,
      workspaces: newConfig.workspaces ?? pluginConfig.workspaces,
      profiles: newConfig.profiles ?? pluginConfig.profiles,
    };
    syncProfiles();
  }

  return { create, onConfigurationChanged };
}

export = init;
