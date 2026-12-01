/**
 * pi 子进程资源观测（performance.md §1.3 的 RSS 安全阀）。
 *
 * `process.memoryUsage()` 只能看到扩展宿主自己；pi 的 RSS 必须问操作系统。
 * macOS/Linux 用 `ps -o rss=`（KB），Windows 没有 ps 时返回 null，UI 显示 `—`。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * 读取指定 pid 的常驻内存（字节）。
 *
 * @returns 读取失败 / pid 无效 / 平台不支持时返回 null，绝不抛错。
 */
export async function readProcessRss(pid: number | null | undefined): Promise<number | null> {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 1000 });
    const kb = Number.parseInt(stdout.trim(), 10);
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : null;
  } catch {
    return null;
  }
}
