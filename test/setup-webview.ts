/**
 * webview 测试的全局垫片：`bridge.ts` 在模块加载时就调用 `acquireVsCodeApi()`，
 * 所以必须在任何组件 import 之前把它挂到 globalThis 上。
 */
import { vi } from "vitest";

/** 与测试共享的 postMessage spy（webview → 宿主）。 */
export const postMessage = vi.fn();

Object.assign(globalThis, {
  acquireVsCodeApi: () => ({
    postMessage,
    getState: () => undefined,
    setState: () => undefined,
  }),
});
