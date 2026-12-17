import type { ClockPort } from "../src/extension/ports/clock";

/**
 * 测试用：`-e` shim 的 `on("session_start", …)` 处理器挂在 api 对象上的键。
 *
 * 工具现在不在 load 阶段注册（pi ≥1.8 同名工具冲突会直接杀掉 pi），
 * 测试需要先“进入会话”再检查工具表。
 */
export const SHIM_TOOL_OWNER_KEY = Symbol.for("pi-bridge.test.shim-session-start");

/** 可控时钟：让超时与节流在单测里立即发生。 */
export function createFakeClock(): { clock: ClockPort; advance: (ms: number) => void; pending: () => number } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();

  return {
    clock: {
      now: () => now,
      setTimeout(callback, ms) {
        const id = nextId++;
        timers.set(id, { at: now + ms, callback });
        return id;
      },
      clearTimeout(handle) {
        timers.delete(handle as number);
      },
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    pending: () => timers.size,
  };
}
