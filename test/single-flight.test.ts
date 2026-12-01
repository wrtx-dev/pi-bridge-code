import { describe, expect, it, vi } from "vitest";
import { SingleFlight } from "../src/extension/core/single-flight";

describe("SingleFlight", () => {
  it("同 key 的并发调用只执行一次并共享结果", async () => {
    const flight = new SingleFlight<string>();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const task = vi.fn(async () => {
      await gate;
    });

    const a = flight.run("file", task);
    const b = flight.run("file", task);
    expect(a).toBe(b);
    await Promise.resolve();
    expect(task).toHaveBeenCalledTimes(1);
    expect(flight.size).toBe(1);

    release();
    await a;
    expect(flight.size).toBe(0);
  });

  it("不同 key 并行执行", async () => {
    const flight = new SingleFlight<string>();
    const task = vi.fn(async () => undefined);
    await Promise.all([flight.run("a", task), flight.run("b", task)]);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("失败会传播给所有等待者并清理 key，可重试", async () => {
    const flight = new SingleFlight<string>();
    const failing = vi.fn(async () => {
      throw new Error("boom");
    });
    const a = flight.run("file", failing);
    const b = flight.run("file", failing);
    await expect(a).rejects.toThrow("boom");
    await expect(b).rejects.toThrow("boom");
    expect(flight.size).toBe(0);

    await expect(flight.run("file", async () => undefined)).resolves.toBeUndefined();
  });
});
