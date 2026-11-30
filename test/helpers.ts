import type { ClockPort } from "../src/extension/ports/clock";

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
