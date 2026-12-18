/**
 * 多会话进程池：活跃会话 + 后台会话的激活、空闲回收与 LRU。
 *
 * 从 host.ts 拆出（review P2-5）；不认识 vscode/PiSession，只依赖注入的端口，
 * 因此可以用假会话做单测，也可以接真实 PiSession 做集成测试。
 */
import { selectLruVictims } from "./lru";

export interface SessionPoolEntry {
  key: string;
  lastUsed: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

export interface SessionPoolPorts<E extends SessionPoolEntry> {
  /** 后台会话空闲超时（ms）；≤0 表示不回收。 */
  getIdleTimeout(): number;
  /** 允许保留的后台进程数。 */
  getMaxIdle(): number;
  /** 后台还在跑长任务时不能回收。 */
  isBusy(entry: E): boolean;
  /** 切到后台：取消挂起的阻塞交互。 */
  onDeactivate(entry: E): void;
  /** 成为活跃会话：重绑 webview/状态栏。 */
  onActivate(entry: E): void;
  /** 没有活跃会话：回退到空 VM。 */
  onNoActive(): void;
  log(line: string): void;
  /** 真正关闭进程；reason 用于诊断。 */
  dispose(entry: E, reason: string): Promise<void>;
}

export class SessionPool<E extends SessionPoolEntry> {
  private readonly entries = new Map<string, E>();
  private current: E | null = null;
  /** 正在异步关闭的 entry（按身份，不按 key，避免 rekey 后共享 key 互相阻塞）。 */
  private readonly disposing = new Set<E>();

  constructor(private readonly ports: SessionPoolPorts<E>) {}

  /** 当前活跃（绑定在前台）的 entry。 */
  get active(): E | null {
    return this.current;
  }

  /** 池中全部会话（含后台）。 */
  get size(): number {
    return this.entries.size;
  }

  /** 加入一个新会话；不自动激活。 */
  add(entry: E): void {
    this.entries.set(entry.key, entry);
  }

  /** 按 key（sessionFile）取会话。 */
  get(key: string): E | undefined {
    return this.entries.get(key);
  }

  /** 列举办有会话（按加入顺序）。 */
  all(): E[] {
    return [...this.entries.values()];
  }

  /** 按 key 移除会话并清理空闲计时；移除当前活跃会话时通知 onNoActive。 */
  delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.clearIdle(entry);
    if (this.current === entry) {
      this.current = null;
      this.ports.onNoActive();
    }
    return this.entries.delete(key);
  }

  /**
   * 握手后 key 从临时名换成真实 sessionFile。
   *
   * @returns 占用该 key 的另一个 entry（冲突时保持两边原状，由调用方决定
   * 关闭新进程并激活已有会话）；成功返回 null。
   */
  rekey(entry: E, key: string): E | null {
    if (!key || key === entry.key) return null;
    const existing = this.entries.get(key);
    if (existing && existing !== entry) return existing;
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    entry.key = key;
    this.entries.set(key, entry);
    return null;
  }

  /**
   * 强制把 entry 的 key 换成 `key`，返回被顶掉的旧 entry（若有）。
   *
   * 与 `rekey` 不同，这里不做冲突保护：调用方已经决定当前 entry 拥有该 key，
   * 用来避免"先 await dispose 再 rekey"期间 key 仍然过期。
   */
  rekeyForce(entry: E, key: string): E | null {
    if (!key || key === entry.key) return null;
    const existing = this.entries.get(key);
    if (existing === entry) return null;
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    entry.key = key;
    this.entries.set(key, entry);
    return existing ?? null;
  }

  /** 按身份移除 entry，避免失败清理时误删 rekey 后共享 key 上的健康会话。 */
  remove(entry: E): boolean {
    if (this.entries.get(entry.key) !== entry) return false;
    return this.delete(entry.key);
  }

  /** 激活会话；旧活跃会话转后台并开始空闲计时。 */
  activate(entry: E): boolean {
    // 先校验身份：rekeyForce 后 current 可能指向已不在 entries 里的 displaced entry。
    if (this.disposing.has(entry) || this.entries.get(entry.key) !== entry) {
      this.ports.log(`[session] 拒绝激活已移除/关闭中的会话 ${entry.key}`);
      return false;
    }
    if (this.current === entry) return true;
    const previous = this.current;
    if (previous) {
      this.ports.onDeactivate(previous);
      this.scheduleIdle(previous);
    }

    this.current = entry;
    entry.lastUsed = Date.now();
    this.clearIdle(entry);
    this.ports.onActivate(entry);
    void this.enforceLru();
    return true;
  }

  /** 清除后台会话的空闲回收定时器（激活/移除时用）。 */
  clearIdle(entry: E): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  }

  /** 后台会话超过空闲时间就回收；仍在跑则再等一轮。 */
  scheduleIdle(entry: E): void {
    this.clearIdle(entry);
    const timeout = this.ports.getIdleTimeout();
    if (timeout <= 0) return;
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (this.current === entry) return;
      if (this.ports.isBusy(entry)) {
        this.scheduleIdle(entry);
        return;
      }
      this.ports.log(`[session] 空闲回收 ${entry.key}`);
      void this.disposeEntry(entry, "idle-timeout");
    }, timeout);
  }

  /** 后台进程超过 `maxIdle` 时按 LRU 回收（跳过活跃会话）。 */
  async enforceLru(): Promise<void> {
    const max = this.ports.getMaxIdle();
    // 快照保留 entry 身份：只按 key 复核会把"复用同一个 key 的新 entry"误当旧 victim。
    const snapshot = new Map(this.all().map((entry) => [entry.key, entry] as const));
    const victims = selectLruVictims(
      [...snapshot.values()].map((entry) => ({ key: entry.key, lastUsed: entry.lastUsed })),
      this.current?.key ?? null,
      max,
    );
    for (const key of victims) {
      const original = snapshot.get(key);
      const victim = this.entries.get(key);
      // await 期间用户可能切走、rekey 或新会话占用了同一个 key，必须按身份复核。
      if (!original || victim !== original || victim === this.current || this.disposing.has(victim)) continue;
      this.ports.log(`[session] LRU 回收 ${key}（上限 ${max}）`);
      await this.disposeEntry(victim, "lru");
    }
  }

  /** 关闭一个会话；若它是活跃会话则先回退到空态。 */
  async disposeEntry(entry: E, reason: string): Promise<void> {
    if (this.disposing.has(entry)) return;
    this.disposing.add(entry);
    this.clearIdle(entry);
    // 身份安全：rekeyForce 后 displaced.key 可能与存活 entry 相同，不能按 key 误删。
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    if (this.current === entry) {
      this.current = null;
      this.ports.onNoActive();
    }
    try {
      await this.ports.dispose(entry, reason);
    } finally {
      this.disposing.delete(entry);
    }
  }

  /** 扩展关闭时逐个释放（不触发 UI 回调之外的逻辑）。 */
  async disposeAll(reason = "dispose"): Promise<void> {
    const entries = this.all();
    for (const entry of entries) this.clearIdle(entry);
    this.current = null;
    this.entries.clear();
    for (const entry of entries) await this.ports.dispose(entry, reason);
  }
}
