/** 把基准需要的模块单独打成 ESM（不改动 dist 产物）。 */
import { build } from "esbuild";

await build({
  entryPoints: ["src/extension/rpc/framing.ts", "src/extension/core/transcript.ts", "src/extension/rpc/records.ts", "src/extension/core/diff.ts"],
  outdir: "dist-bench",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});
