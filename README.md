# VaelJS for Visual Studio Code

Official Visual Studio Code extension for [VaelJS](https://vaeljs.com) (`vjs` / `vjs-lite`), designed as both the standalone VaelJS editor experience and an extensible base for VaelJS-embedding tools.

## Features

- **Deno-style Path Enablement**:
  - Auto-enables when `vael.jsonc`, `vael.json`, `vaeljs.jsonc`, or `vaeljs.json` is detected.
  - Fine-grained control with `vaeljs.enable`, `vaeljs.enablePaths`, and `vaeljs.disablePaths`.
- **Dual-Layer LSP & TypeScript IntelliSense**:
  - Runs `vjs lsp --stdio` per trusted, enabled workspace folder for VaelJS diagnostics, hover, completions, and go-to-definition.
  - Bundles a TypeScript Server Plugin (`@vaelworks/ts-vaeljs-plugin`) active only on VaelJS-enabled paths so you keep full TypeScript type checking while gaining IntelliSense for `vael:*`, `node:*`, `vael.jsonc` `imports`, `.vts`/`.vjs` files, and cached `gh:`/`github:`/`https:` modules.
- **Tasks (`vaeljs` Task Provider)**:
  - Auto-discovers `tasks` from `vael.jsonc` / `vael.json` / `vaeljs.jsonc` and runs them via `vjs tasks run <name>`.
- **Testing (`vael:test` & `node:test`)**:
  - Integrates with VS Code's Test Explorer to discover and run both `vael:test` and `node:test` suites via `vjs test` (default, runs both) or optional `node --test` (`vaeljs.testing.runner`).
- **Extensible Runtime Profile API**:
  - Supports VaelJS embedders that expose a subset of `vael:*` modules or add custom host modules (e.g. `hearth:*`) via `vaeljs.profiles` settings or the exported VS Code Extension API (`vaelworks.vaeljs`).

## Consuming the Runtime Profile API from Sibling Extensions

```ts
import * as path from "node:path";
import * as vscode from "vscode";
import type { VaelExtensionApi } from "vaeljs-vscode-plugin";

const vaelExt = vscode.extensions.getExtension<VaelExtensionApi>("vaelworks.vaeljs");
const api = await vaelExt?.activate();

const registration = api?.registerProfile({
  id: "my-vael-tool",
  label: "My VaelJS Tool",
  extends: "lite",
  paths: [".mytool"],
  allowModules: ["vael:os/*", "vael:fs", "vael:path"],
  denyModules: ["vael:os/exec"],
  nodeCompat: false,
  hostSchemes: ["mytool:"],
  extraDtsFiles: [path.join(context.extensionPath, "types", "mytool.d.ts")],
});
```

## Development

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
pnpm package
```

## Publishing (OIDC Trusted Publishing)

Both marketplaces are published to with GitHub Actions OIDC Trusted
Publishing only — no personal access token secrets are stored in this
repository. The publish job requests `id-token: write` and every action
is pinned to an exact commit SHA.

Configure these trusted-publisher entries once, in each portal:

- **VS Code Marketplace** (<https://marketplace.visualstudio.com/manage/publishers/vaelworks> → your extension → *Trusted Publishing*):
  - Organization: `vaelworks`
  - Repository: `vaeljs-vscode-plugin`
  - Workflow: `publish.yml`
- **Open VSX** (<https://open-vsx.org> → namespace `vaelworks` → *Settings → Trusted Publishing*):
  - Organization: `vaelworks`
  - Repository: `vaeljs-vscode-plugin`
  - Workflow: `publish.yml`

Publishing is triggered by pushing a `v*` tag that matches `version`
in `package.json`, or manually via *workflow_dispatch* (`dry_run`
defaults to `true` and only builds/packages the VSIX). The VS Code
Marketplace step runs `pnpm exec vsce publish --oidc --packagePath vaeljs.vsix`
(`@vscode/vsce` v4+); the Open VSX step uses the SHA-pinned
`HaaLeo/publish-vscode-extension` action with `trustedPublishing: true`
and `extensionFile: vaeljs.vsix`.
