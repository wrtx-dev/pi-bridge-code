import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createChannel, PiSupervisor } from "../src/extension/rpc/supervisor";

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

  it("PiSupervisor stderr 按行限长且只留尾部 200 行（T162）", async () => {
    const supervisor = new PiSupervisor({
      executable: process.execPath,
      args: [
        "-e",
        'process.stderr.write("x".repeat(5000)+"\\n"); for(let i=0;i<300;i++) process.stderr.write("line"+i+"\\n"); setTimeout(()=>{},5000);',
      ],
      cwd: process.cwd(),
      onStderr: () => undefined,
    });
    supervisor.start();
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && !supervisor.recentStderr().includes("line299")) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await supervisor.stop();
    const lines = supervisor.recentStderr().split("\n");
    expect(lines.length).toBeLessThanOrEqual(200);
    expect(lines.every((line) => line.length <= 2000)).toBe(true);
    expect(lines.includes("line299")).toBe(true);
    expect(lines.includes("line0")).toBe(false);
  }, 20_000);

  it("PiSupervisor.stop 会连孙进程一起终止（进程组，T162）", async () => {
    if (process.platform === "win32") return; // Windows 无进程组语义
    let out = "";
    const supervisor = new PiSupervisor({
      executable: process.execPath,
      args: [
        "-e",
        'const {spawn}=require("child_process"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); process.stdout.write(String(c.pid)+"\\n"); setInterval(()=>{},1000);',
      ],
      cwd: process.cwd(),
      onStderr: () => undefined,
    });
    const channel = supervisor.start();
    channel.onData((chunk) => {
      out += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    });
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && !/^\d+/.test(out)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const grandchild = Number.parseInt(out.trim(), 10);
    expect(Number.isFinite(grandchild)).toBe(true);
    await supervisor.stop();
    // 孙进程应已死（组 SIGKILL）
    let alive = true;
    for (let attempt = 0; attempt < 50 && alive; attempt += 1) {
      try {
        process.kill(grandchild, 0);
        alive = true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  }, 20_000);

  it("pi 先退出时 stop 仍清掉剩余进程组（T228）", async () => {
    if (process.platform === "win32") return;
    let out = "";
    const supervisor = new PiSupervisor({
      executable: process.execPath,
      args: [
        "-e",
        'const {spawn}=require("child_process"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); process.stdout.write(String(c.pid)+"\\n"); setTimeout(()=>process.exit(0), 50);',
      ],
      cwd: process.cwd(),
      onStderr: () => undefined,
    });
    const channel = supervisor.start();
    channel.onData((chunk) => {
      out += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    });
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && !/^\d+/.test(out)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const grandchild = Number.parseInt(out.trim(), 10);
    expect(Number.isFinite(grandchild)).toBe(true);
    // 等 pi 自己退出（exitCode 就绪）后再 stop。
    await new Promise((resolve) => setTimeout(resolve, 300));
    await supervisor.stop();
    let alive = true;
    for (let attempt = 0; attempt < 50 && alive; attempt += 1) {
      try {
        process.kill(grandchild, 0);
        alive = true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  }, 20_000);
});
