/** 运行长列表渲染基准（默认被 skip，这里打开环境变量后执行）。 */
import { spawnSync } from "node:child_process";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(npx, ["vitest", "run", "test/render-bench.test.tsx"], {
  stdio: "inherit",
  env: { ...process.env, PI_BRIDGE_RENDER_BENCH: "1" },
});
process.exit(result.status ?? 1);
