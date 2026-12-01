/**
 * 按 key 合并并发任务：同一个 key 在第一次任务结束前只执行一次。
 *
 * 用于打开会话：pi 启动约 500ms，空态/历史面板双击会并行创建两个进程。
 */
export class SingleFlight<K> {
  private readonly inflight = new Map<K, Promise<void>>();

  /** 正在执行的任务数（测试/诊断用）。 */
  get size(): number {
    return this.inflight.size;
  }

  /**
   * 执行任务；同 key 的并发调用返回同一个 Promise。
   *
   * 任务失败会原样抛给所有等待者，并在结束后清理 key。
   */
  run(key: K, task: () => Promise<void> | void): Promise<void> {
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise: Promise<void> = Promise.resolve()
      .then(task)
      .finally(() => {
        // 只清理自己，避免迟到的旧任务删掉同 key 的新任务。
        if (this.inflight.get(key) === promise) this.inflight.delete(key);
      });
    this.inflight.set(key, promise);
    return promise;
  }
}
