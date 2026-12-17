/**
 * 两个输出通道（architecture.md §8）：
 * - `Pi Bridge`：扩展自己的诊断
 * - `Pi Bridge (pi)`：pi 的 stderr，只做展示，绝不当作协议
 *
 * OutputChannel 的缓冲由 VS Code 管理，扩展不落盘、也没有文件轮转；
 * performance.md §1.8 已按"诊断零 I/O"收敛口径（R2-13）。
 */
import * as vscode from "vscode";

export interface Outputs extends vscode.Disposable {
  log(line: string): void;
  logPi(chunk: string): void;
  show(): void;
}

/** 给每行加上时间戳，日志滚动排查时才有用。 */
function stamp(line: string): string {
  return `[${new Date().toISOString()}] ${line}`;
}

export function createOutputs(): Outputs {
  const extension = vscode.window.createOutputChannel("Pi Bridge");
  const pi = vscode.window.createOutputChannel("Pi Bridge (pi)");
  /** stderr 按行缓冲：stderr 片段边界不按行对齐，直接打会插入行中间（T174）。 */
  let piPending = "";

  return {
    log(line) {
      extension.appendLine(stamp(line));
    },
    logPi(chunk) {
      piPending += chunk;
      const lines = piPending.split("\n");
      piPending = lines.pop() ?? "";
      for (const line of lines) pi.appendLine(stamp(line.replace(/\r$/, "")));
      // 一直不换行的巨量诊断：不无限缓冲，整段当成一行落盘。
      if (piPending.length > 8192) {
        pi.appendLine(stamp(piPending));
        piPending = "";
      }
    },
    show() {
      extension.show(true);
    },
    dispose() {
      extension.dispose();
      pi.dispose();
    },
  };
}
