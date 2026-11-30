import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// webview 构建：产物写到 dist/webview，供 SidebarView 以 localResourceRoots 加载。
// 用 `vite build`（而不是 dev server）是为了在 CSP 下只依赖 nonce 与 cspSource，
// 不引入第二条网络来源（VS Code webview 的默认 CSP 会拦 dev server 的 HMR socket）。
export default defineConfig({
  root: "src/webview",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist/webview",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: process.env.PI_BRIDGE_SOURCEMAP === "1",
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
