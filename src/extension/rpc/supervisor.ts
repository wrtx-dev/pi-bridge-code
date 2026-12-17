/**
 * 子进程管理层：解析可执行文件、spawn、stderr 采集、优雅关停。
 *
 * 关停顺序固定（docs/rpc-adapter.md §11 铁律 12）：
 * `stdin.end()` → 等 5s → SIGTERM → 等 2s → SIGKILL。
 * stdout 只走协议，stderr 只做诊断（铁律 10、13）。
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { RpcChannel } from "./client";

export interface ExecutableProbe {
  path: string;
  source: "config" | "env" | "path" | "fallback";
}

/** stderr 保留的行数：崩溃报告够用，又不至于把内存吃掉（architecture.md §3.3）。 */
const MAX_STDERR_LINES = 200;

/** 判断路径是否可执行（Windows 上补常见后缀）。 */
async function isExecutable(path: string): Promise<boolean> {
  const candidates = process.platform === "win32" ? [path, `${path}.exe`, `${path}.cmd`] : [path];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return true;
    } catch {
      // 继续试下一个候选；全部失败才算没找到。
    }
  }
  return false;
}

/**
 * 解析 pi 可执行文件：配置 → `PI_BIN` → PATH → `~/.pi/agent/bin/pi`。
 *
 * 不走 `which` 子进程：解析发生在打开面板之后，不能为了探测再付一次 spawn 成本
 * （docs/performance.md §2）。真正的存在性错误由 spawn 的 ENOENT 兜底。
 */
export async function resolvePiExecutable(options: {
  configured?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<ExecutableProbe | null> {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();

  const configured = options.configured?.trim();
  if (configured && (await isExecutable(configured))) return { path: configured, source: "config" };

  const fromEnv = env.PI_BIN?.trim();
  if (fromEnv && (await isExecutable(fromEnv))) return { path: fromEnv, source: "env" };

  const pathEntries = (env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const dir of pathEntries) {
    const candidate = join(dir, "pi");
    if (await isExecutable(candidate)) return { path: candidate, source: "path" };
  }

  const fallback = join(home, ".pi", "agent", "bin", "pi");
  if (await isExecutable(fallback)) return { path: fallback, source: "fallback" };

  return null;
}

/** 把子进程包装成 RpcChannel：写入等 drain，读取持续消费（铁律 2、3）。 */
export function createChannel(child: ChildProcessWithoutNullStreams): RpcChannel {
  // 常驻 stdin error 监听：写入 resolve 后的异步 EPIPE / stop 后 end 的迟到错误不会变成未捕获异常（T141）。
  child.stdin.on("error", () => undefined);
  return {
    write(line) {
      return new Promise<void>((resolve, reject) => {
        if (!child.stdin.writable) {
          reject(new Error("pi 的 stdin 已关闭"));
          return;
        }
        // 背压期间子进程退出（stdin 被关）时 write 的 Promise 也必须结算，否则调用方会永久挂起（T141）。
        const onError = (error: Error): void => {
          cleanup();
          reject(error);
        };
        const onClose = (): void => {
          cleanup();
          reject(new Error("pi 的 stdin 已关闭"));
        };
        const flush = (): void => {
          cleanup();
          resolve();
        };
        const cleanup = (): void => {
          child.stdin.off("drain", flush);
          child.stdin.off("error", onError);
          child.stdin.off("close", onClose);
        };
        child.stdin.once("error", onError);
        child.stdin.once("close", onClose);
        // write() 返回 false 时必须等 drain，否则大消息会打满管道。
        if (child.stdin.write(line, "utf8")) flush();
        else child.stdin.once("drain", flush);
      });
    },
    onData(listener) {
      child.stdout.on("data", listener);
      return () => child.stdout.off("data", listener);
    },
    onClose(listener) {
      const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
        listener(`pi 进程退出（code=${String(code)}, signal=${String(signal)}）`);
      };
      const onError = (error: Error): void => listener(`pi 进程错误: ${error.message}`);
      child.on("exit", onExit);
      child.on("error", onError);
      return () => {
        child.off("exit", onExit);
        child.off("error", onError);
      };
    },
  };
}

export interface SupervisorOptions {
  executable: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  onStderr: (chunk: string) => void;
}

export class PiSupervisor {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly stderrLines: string[] = [];
  private stopping = false;

  constructor(private readonly options: SupervisorOptions) {}

  /** 当前进程 pid；未启动时为 null。 */
  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  get running(): boolean {
    return this.child !== null && !this.stopping;
  }

  /** 最近 200 行 stderr，供崩溃报告使用。 */
  recentStderr(): string {
    return this.stderrLines.join("");
  }

  /**
   * 启动进程并返回协议通道。调用方负责 dispose 返回值关联的监听。
   *
   * @throws 当 spawn 本身同步失败（例如参数非法）时抛出
   */
  start(): RpcChannel {
    if (this.child) throw new Error("pi 进程已在运行");
    this.stopping = false;

    const child = spawn(this.options.executable, this.options.args, {
      cwd: this.options.cwd,
      env: this.options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.stderrLines.push(chunk);
      if (this.stderrLines.length > MAX_STDERR_LINES) this.stderrLines.shift();
      this.options.onStderr(chunk);
    });

    return createChannel(child);
  }

  /** 优雅关停：EOF → 5s → SIGTERM → 2s → SIGKILL。可重入。 */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.stopping = true;
    if (child.exitCode !== null || child.signalCode !== null) {
      this.child = null;
      return;
    }

    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    try {
      child.stdin.end();
    } catch {
      // stdin 可能已经断开，继续走信号阶梯。
    }
    if (await waitFor(exited, 5000)) {
      this.child = null;
      return;
    }
    child.kill("SIGTERM");
    if (await waitFor(exited, 2000)) {
      this.child = null;
      return;
    }
    child.kill("SIGKILL");
    await waitFor(exited, 2000);
    this.child = null;
  }
}

/** 等待 Promise 完成，超时返回 false；用于关停阶梯。 */
async function waitFor(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const result = await Promise.race([promise.then(() => true as const), timeout]);
  if (timer) clearTimeout(timer);
  return result;
}
