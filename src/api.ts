import type * as vscode from "vscode";
import type { PathEnablementResult } from "./core/pathEnablement";
import type { VaelRuntimeProfile } from "./core/profiles";

export type { VaelRuntimeProfile };

/**
 * Public VS Code Extension API exported by `vaelworks.vaeljs` (`activate()`).
 *
 * Sibling VaelJS-based tool extensions (e.g. Vaelhearth, Vaelflow, Vaelrun)
 * can consume this API via:
 *
 * ```ts
 * const vael = vscode.extensions.getExtension<VaelExtensionApi>("vaelworks.vaeljs");
 * const api = await vael?.activate();
 * const disposable = api?.registerProfile({
 *   id: "vaelhearth",
 *   label: "Vaelhearth",
 *   extends: "lite",
 *   paths: [".vael"],
 *   allowModules: ["vael:os/*", "vael:fs", "vael:path"],
 *   hostSchemes: ["hearth:"],
 *   extraDtsFiles: [path.join(ctx.extensionPath, "types", "hearth.d.ts")],
 * });
 * ```
 */
export interface VaelExtensionApi {
  readonly apiVersion: 1;

  /**
   * Registers a custom VaelJS runtime profile (module subset, extra host `.d.ts`
   * declarations, path matchers, trigger files, or custom LSP command).
   * Dispose the returned disposable to unregister.
   */
  registerProfile(profile: VaelRuntimeProfile): vscode.Disposable;

  /** Lists all registered profiles (built-in, workspace settings, and extension-registered). */
  getProfiles(): VaelRuntimeProfile[];

  /** Evaluates whether VaelJS is enabled for a given document or folder URI. */
  isPathEnabled(uri: vscode.Uri): PathEnablementResult;

  /** Resolves the active runtime profile for a given document or folder URI. */
  getProfileForUri(uri: vscode.Uri): VaelRuntimeProfile;

  /** Fires whenever registered profiles or workspace enablement settings change. */
  readonly onDidChangeProfiles: vscode.Event<void>;
}
