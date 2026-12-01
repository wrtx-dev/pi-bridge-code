import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export type DiagnosticLogger = (event: string, details?: Record<string, unknown>) => void;

/** 关闭时的空实现：调用方不需要到处写 `if (diagnosticsEnabled)`。 */
export const noopDiagnosticLogger: DiagnosticLogger = () => undefined;

/**
 * 创建写入扩展 global storage 的 JSONL 诊断记录器。
 *
 * **仅开发/调试时启用**（`ExtensionMode.Development`，或显式 `PI_BRIDGE_DIAGNOSTICS=1`）。
 * 生产安装下返回空实现，不创建目录、不写盘、不产生任何 I/O。
 * 文件放在工作区之外，异步串行落盘，避免阻塞扩展激活。
 *
 * @param storagePath 扩展的 global storage 目录
 * @param enabled 是否启用；false 时直接返回空实现
 * @returns 写日志函数；磁盘不可写时静默丢弃诊断信息，不能阻断扩展激活
 */
export function createDiagnosticLogger(storagePath: string, enabled: boolean): DiagnosticLogger {
  if (!enabled) return noopDiagnosticLogger;

  const filePath = join(storagePath, "diagnostics.log");
  let queue = Promise.resolve();

  return (event, details = {}) => {
    const record = { timestamp: new Date().toISOString(), event, ...details };
    queue = queue.then(async () => {
      try {
        await mkdir(storagePath, { recursive: true });
        await appendFile(filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
      } catch {
        // 诊断日志写入失败不能改变扩展的正常行为。
      }
    });
  };
}
