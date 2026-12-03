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
    expect(pool.rekey(a, "/sessions/a.jsonl")).toBeNull();
    expect(pool.get("new-1")).toBeUndefined();
    expect(pool.get("/sessions/a.jsonl")).toBe(a);
  });

  it("rekey 冲突时保留原 entry，不覆盖、不丢进程（R3-1）", () => {
    const { pool } = makePool();
    const first = entry("new-1");
    const second = entry("new-2");
    pool.add(first);
    pool.add(second);
    pool.rekey(first, "/sessions/shared.jsonl");

    expect(pool.rekey(second, "/sessions/shared.jsonl")).toBe(first);
    expect(pool.get("/sessions/shared.jsonl")).toBe(first);
    expect(pool.get("new-2")).toBe(second);
  });

  it("rekeyForce 原子抢占 key 并返回被顶掉的 entry", async () => {
    const { pool } = makePool();
    const first = entry("new-1");
    const second = entry("new-2");
    pool.add(first);
    pool.add(second);
    pool.rekey(first, "/sessions/shared.jsonl");

    expect(pool.rekeyForce(second, "/sessions/shared.jsonl")).toBe(first);
    expect(pool.get("/sessions/shared.jsonl")).toBe(second);
    expect(pool.get("new-2")).toBeUndefined();
    expect(pool.get("new-1")).toBeUndefined();

    // 回收 displaced 不能按 key 误删已经顶上去的存活 entry。
    await pool.disposeEntry(first, "duplicate");
    expect(pool.get("/sessions/shared.jsonl")).toBe(second);
  });

  it("rekey 冲突回收时先激活新 entry，旧活跃会话只 deactivate 一次", async () => {
    const { pool, deactivated, noActive } = makePool();
    const first = entry("new-1");
    const second = entry("new-2");
    pool.add(first);
    pool.add(second);
    pool.activate(first);
    pool.rekeyForce(second, "/sessions/shared.jsonl");
    pool.activate(second);
    await pool.disposeEntry(first, "duplicate");

    expect(deactivated).toEqual(["new-1"]);
    expect(noActive()).toBe(0);
    expect(pool.active).toBe(second);
    expect(pool.get("/sessions/shared.jsonl")).toBe(second);
  });

  it("已移除/正在关闭的 entry 不能再被激活", async () => {
    const { pool } = makePool();
    const gone = entry("gone");
    pool.add(gone);
    await pool.disposeEntry(gone, "test");
    expect(pool.activate(gone)).toBe(false);
    expect(pool.active).toBeNull();
  });

  it("dispose 挂起期间 activate 被拒绝（不会把已移除会话设为活跃）", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { pool } = makePool({ dispose: async () => blocked });
    const gone = entry("gone");
    pool.add(gone);
    const disposing = pool.disposeEntry(gone, "test");
    expect(pool.activate(gone)).toBe(false);
    expect(pool.active).toBeNull();
    release();
    await disposing;
  });

  it("remove 按身份删除，不会误删共享 key 上的健康会话", () => {
    const { pool } = makePool();
    const healthy = entry("shared");
    const failed = entry("new-2");
    pool.add(healthy);
    pool.add(failed);
    expect(pool.remove(failed)).toBe(true);
    expect(pool.get("shared")).toBe(healthy);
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
