import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";

const watch = process.argv.includes("--watch");

const tsPluginOutDir = path.resolve(
  "node_modules",
  "@vaelworks",
  "ts-vaeljs-plugin",
);

function ensureTsPluginPackageJson() {
  fs.mkdirSync(tsPluginOutDir, { recursive: true });
  const pkgPath = path.join(tsPluginOutDir, "package.json");
  const pkg = {
    name: "@vaelworks/ts-vaeljs-plugin",
    version: "0.0.0-alpha.0",
    main: "index.js",
  };
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
}

ensureTsPluginPackageJson();

const extensionCtx = await esbuild.context({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  format: "cjs",
  minify: !watch,
  sourcemap: watch,
  sourcesContent: false,
  platform: "node",
  target: "node20",
  outfile: "dist/extension.js",
  external: ["vscode"],
  logLevel: "info",
});

const tsPluginCtx = await esbuild.context({
  entryPoints: ["src/ts-plugin/index.ts"],
  bundle: true,
  format: "cjs",
  minify: !watch,
  sourcemap: watch,
  sourcesContent: false,
  platform: "node",
  target: "node20",
  outfile: path.join(tsPluginOutDir, "index.js"),
  external: ["typescript"],
  logLevel: "info",
});

const testCtx = await esbuild.context({
  entryPoints: [
    "src/core/manifest.ts",
    "src/core/pathEnablement.ts",
    "src/core/profiles.ts",
    "src/core/remoteCache.ts",
    "src/core/executable.ts",
    "src/core/testDiscovery.ts",
    "src/ts-plugin/resolver.ts",
  ],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  outdir: "dist-test",
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
});

if (watch) {
  await Promise.all([
    extensionCtx.watch(),
    tsPluginCtx.watch(),
    testCtx.watch(),
  ]);
} else {
  await Promise.all([
    extensionCtx.rebuild(),
    tsPluginCtx.rebuild(),
    testCtx.rebuild(),
  ]);
  await Promise.all([
    extensionCtx.dispose(),
    tsPluginCtx.dispose(),
    testCtx.dispose(),
  ]);
}
