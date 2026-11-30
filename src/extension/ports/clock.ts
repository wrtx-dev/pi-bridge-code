/**
 * 时钟端口：让超时逻辑在单测里可控（docs/architecture.md §11.1）。
 * 生产实现直接包系统定时器。
 */
export interface ClockPort {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** 系统时钟。只在宿主进程里使用，webview 不得引用。 */
export const systemClock: ClockPort = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
