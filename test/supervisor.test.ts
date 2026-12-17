import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createChannel } from "../src/extension/rpc/supervisor";

describe("createChannel（T141）", () => {
  it("stdin 背压等待 drain 期间被关闭时写入立即拒绝", async () => {
    const stdin = Object.assign(new EventEmitter(), {
      writable: true,
      write: () => false, // 返回 false = 背压，等待 drain
    });
    const child = { stdin, stdout: new EventEmitter(), on: () => undefined, off: () => undefined };
    const channel = createChannel(child as unknown as Parameters<typeof createChannel>[0]);
    const pending = channel.write('{"id":"req-1"}\n');
    stdin.emit("close");
    await expect(pending).rejects.toThrow("stdin 已关闭");
  });

  it("写成功后只保留常驻 error 监听，无残留 drain/close 监听", async () => {
    const stdin = Object.assign(new EventEmitter(), {
      writable: true,
      write: () => true,
    });
    const child = { stdin, stdout: new EventEmitter(), on: () => undefined, off: () => undefined };
    const channel = createChannel(child as unknown as Parameters<typeof createChannel>[0]);
    await channel.write('{"id":"req-1"}\n');
    expect(stdin.listenerCount("drain")).toBe(0);
    expect(stdin.listenerCount("close")).toBe(0);
    // 只有常驻 error 监听（1 个）；per-write error 监听已摘除
    expect(stdin.listenerCount("error")).toBe(1);
  });

  it("无在飞写入时 stdin 异步报错不会变成未捕获异常", () => {
    const stdin = Object.assign(new EventEmitter(), {
      writable: true,
      write: () => true,
    });
    const child = { stdin, stdout: new EventEmitter(), on: () => undefined, off: () => undefined };
    createChannel(child as unknown as Parameters<typeof createChannel>[0]);
    expect(() => stdin.emit("error", new Error("EPIPE"))).not.toThrow();
  });
});
