# vaeljs-vscode-plugin

VS Code extension for VaelJS (`vaelworks.vaeljs`) and extensible base for VaelJS-embedding tools.

## Layout

- `src/core/` — Pure, VS Code-independent modules (manifest JSONC parsing/discovery, Deno-style path enablement, Runtime Profile registry, remote module cache adapter, executable resolution, test discovery & output parsing).
- `src/ts-plugin/` — Bundled TypeScript Language Service Plugin (`@vaelworks/ts-vaeljs-plugin`).
- `src/` — VS Code integration (`extension.ts`, `api.ts`, `workspaceConfig.ts`, `lspClient.ts`, `typesSync.ts`, `taskProvider.ts`, `testController.ts`).
- `schemas/` — JSON Schema for `vael.jsonc` / `vael.json` / `vaeljs.jsonc` / `vaeljs.json`.
- `test/` — Unit tests run via `pnpm test` (`node --test`).

## Commands

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
```
