import { defineConfig } from "vitest/config";

export default defineConfig({
  // 组件测试用 automatic JSX runtime；vitest 默认读不到 tsconfig.webview.json 的 jsx 设置。
  esbuild: { jsx: "automatic" },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "node",
    reporters: ["default"],
  },
});
