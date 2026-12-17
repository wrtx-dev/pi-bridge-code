import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

/**
 * 分层由 lint 强制（docs/architecture.md §11.6）：
 * - webview / shared 不得 import `vscode`
 * - 核心服务不得 import 视图层
 * 这两条一旦破坏，extension host 的单测和 webview 的可移植性会一起消失。
 */
export default tseslint.config(
  { ignores: ["dist/**", "dist-bench/**", "node_modules/**", "node_modules/.cache/**", "coverage/**", "test/fixtures/pi-extensions/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/webview/**/*.{ts,tsx}", "src/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "vscode", message: "webview/shared 不允许依赖 vscode（docs/engineering.md §2）" }],
        },
      ],
    },
  },
  {
    files: ["src/extension/core/**/*.ts", "src/extension/rpc/**/*.ts", "src/extension/ports/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/webview/**", "**/views/**"],
              message: "核心服务不得依赖视图层（docs/architecture.md §11.6）",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/webview/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        fetch: "readonly",
      },
    },
  },
  {
    // 测试用假 pi / 假子代理：独立 Node 进程，需要 Node 全局。
    files: [
      "test/fixtures/fake-pi.mjs",
      "test/fixtures/fake-subagent.mjs",
      "test/fixtures/fake-subagent-many.mjs",
      "test/fixtures/fake-subagent-flood.mjs",
    ],
    languageOptions: {
      globals: {
        process: "readonly",
        URL: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        setInterval: "readonly",
      },
    },
  },
  {
    // 在 VS Code 扩展宿主里运行的冒烟入口必须是 CommonJS。
    files: ["test/smoke/**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        require: "readonly",
        exports: "writable",
        process: "readonly",
        module: "writable",
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    files: ["scripts/**/*.mjs", "*.config.ts", "test/**/*.ts"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
