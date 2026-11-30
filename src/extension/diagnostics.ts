import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export type DiagnosticLogger = (event: string, details?: Record<string, unknown>) => void;

/**
 * 创建写入扩展 global storage 的 JSONL 诊断记录器。
 * 文件放在工作区之外，异步串行落盘，避免阻塞扩展激活。
 * @param storagePath 扩展的 global storage 目录
 * @returns 写日志函数；磁盘不可写时静默丢弃诊断信息，不能阻断扩展激活
 */
export function createDiagnosticLogger(storagePath: string): DiagnosticLogger {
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
