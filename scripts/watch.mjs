import { context as esbuildContext } from "esbuild";
import { build as viteBuild } from "vite";

// 并行 watch：esbuild 打 extension host，vite 打 webview。
const extensionCtx = await esbuildContext({
  entryPoints: ["src/extension/activate.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  sourcemap: true,
  logLevel: "info",
});

await extensionCtx.watch();
console.log("[watch] extension host -> dist/extension.js");

const guardCtx = await esbuildContext({
  entryPoints: ["src/pi-guard/extension.ts"],
  outfile: "dist/pi-guard.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  logLevel: "info",
});
await guardCtx.watch();
console.log("[watch] guard -> dist/pi-guard.js");

await viteBuild({ configFile: "vite.config.ts", build: { watch: {} } });
console.log("[watch] webview -> dist/webview");
