import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // 单测里用桩替换 `vscode`，这样激活路径可以在不启动编辑器的前提下验证。
  resolve: {
    alias: {
      vscode: fileURLToPath(new URL("./test/stubs/vscode.ts", import.meta.url)),
    },
  },
  // 组件测试用 automatic JSX runtime；vitest 默认读不到 tsconfig.webview.json 的 jsx 设置。
  esbuild: { jsx: "automatic" },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup-webview.ts"],
    environment: "node",
    reporters: ["default"],
  },
});
