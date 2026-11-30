/// <reference types="vite/client" />

/** VS Code 注入的 webview API，只在 webview 里存在。 */
interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;
