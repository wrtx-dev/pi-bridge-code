import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionPool, type SessionPoolEntry, type SessionPoolPorts } from "../src/extension/core/session-pool";

interface Entry extends SessionPoolEntry {
  name: string;
}

/** 可控端口：默认 maxIdle=5、不空闲回收、不忙。 */
function makePool(overrides: Partial<SessionPoolPorts<Entry>> = {}) {
  const disposed: Array<{ key: string; reason: string }> = [];
  const activated: string[] = [];
  const deactivated: string[] = [];
  let noActive = 0;
  const ports: SessionPoolPorts<Entry> = {
    getIdleTimeout: () => 0,
    getMaxIdle: () => 5,
    isBusy: () => false,
    onDeactivate: (entry) => deactivated.push(entry.key),
    onActivate: (entry) => activated.push(entry.key),
    onNoActive: () => {
      noActive += 1;
    },
    log: () => undefined,
    dispose: async (entry, reason) => {
      disposed.push({ key: entry.key, reason });
    },
    ...overrides,
  };
  const pool = new SessionPool<Entry>(ports);
  return {
    pool,
    disposed,
    activated,
    deactivated,
    noActive: () => noActive,
  };
}

function entry(key: string): Entry {
  return { key, name: key, lastUsed: 0, idleTimer: null };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionPool", () => {
  it("激活切换会取消旧会话的挂起交互并触发绑定回调", () => {
    const { pool, activated, deactivated } = makePool();
    const a = entry("a");
    const b = entry("b");
    pool.add(a);
    pool.add(b);
    pool.activate(a);
    pool.activate(b);

    expect(pool.active).toBe(b);
    expect(activated).toEqual(["a", "b"]);
    expect(deactivated).toEqual(["a"]);
  });

  it("LRU 只回收后台会话，最旧的先走", async () => {
    const { pool, disposed } = makePool({ getMaxIdle: () => 0 });
    const a = entry("a");
    const b = entry("b");
    a.lastUsed = 1;
    b.lastUsed = 2;
    pool.add(a);
    pool.activate(a);
    pool.add(b);
    pool.activate(b);
    await vi.waitFor(() => expect(disposed.map((item) => item.key)).toContain("a"));

    expect(pool.active).toBe(b);
    expect(disposed).toEqual([{ key: "a", reason: "lru" }]);
  });

  it("后台空闲超时后回收；忙时重新计时", async () => {
    vi.useFakeTimers();
    let busy = true;
    const { pool, disposed } = makePool({
      getIdleTimeout: () => 1000,
      isBusy: () => busy,
    });
    const a = entry("a");
    const b = entry("b");
    pool.add(a);
    pool.add(b);
    pool.activate(a);
    pool.activate(b);

    await vi.advanceTimersByTimeAsync(1000);
    expect(disposed).toHaveLength(0);

    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(disposed).toEqual([{ key: "a", reason: "idle-timeout" }]));
  });

  it("rekey 后按真实会话文件命中", () => {
    const { pool } = makePool();
    const a = entry("new-1");
    pool.add(a);
    pool.rekey(a, "/sessions/a.jsonl");
    expect(pool.get("new-1")).toBeUndefined();
    expect(pool.get("/sessions/a.jsonl")).toBe(a);
  });

  it("关闭活跃会话会回退空态；disposeAll 释放全部", async () => {
    const { pool, disposed, noActive } = makePool();
    const a = entry("a");
    const b = entry("b");
    pool.add(a);
    pool.add(b);
    pool.activate(a);

    await pool.disposeEntry(a, "test");
    expect(pool.active).toBeNull();
    expect(noActive()).toBe(1);
    expect(disposed).toEqual([{ key: "a", reason: "test" }]);

    await pool.disposeAll();
    expect(disposed).toEqual([
      { key: "a", reason: "test" },
      { key: "b", reason: "dispose" },
    ]);
  });
});
