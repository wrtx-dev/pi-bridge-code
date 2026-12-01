/** 把基准需要的模块单独打成 ESM（不改动 dist 产物）。 */
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";

await build({
  entryPoints: ["src/extension/rpc/framing.ts", "src/extension/core/transcript.ts", "src/extension/rpc/records.ts", "src/extension/core/diff.ts"],
  outdir: "dist-bench",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});

// 没有这个标记，Node 会按 CommonJS 解析 dist-bench 并打印 MODULE_TYPELESS 警告。
await writeFile("dist-bench/package.json", `${JSON.stringify({ type: "module" }, null, 2)}\n`);
