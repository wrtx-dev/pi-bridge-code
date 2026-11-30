import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const sourcemap = watch || process.argv.includes("--sourcemap") || process.env.PI_BRIDGE_SOURCEMAP === "1";

/**
 * extension host 产物：单文件 CommonJS，`vscode` 保持 external。
 * 不打包 webview 依赖，只打 Node 侧代码。
 */
const options = {
  entryPoints: ["src/extension/activate.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  sourcemap,
  minify: !watch,
  logLevel: "info",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log("[build:extension] watching src/extension");
} else {
  await build(options);
}
