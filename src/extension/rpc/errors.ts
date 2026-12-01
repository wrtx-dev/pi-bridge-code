/**
 * RPC 层的四类错误（docs/engineering.md §2）。
 * UI 对它们的反应不同，所以必须是四个类型而不是一个带 code 的 Error。
 */

/** 解析失败 / 协议失步。处理：记录原始行到 OutputChannel，连续 3 次重启进程。 */
export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

/** 命令被 pi 明确拒绝（`success:false`）。处理：内联红条 + 按命令给建议。 */
export class CommandRejected extends Error {
  constructor(
    readonly command: string,
    message: string,
  ) {
    super(message);
    this.name = "CommandRejected";
  }
}

/** 进程/管道问题。处理：红条 + 重启按钮。 */
export class TransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransportError";
  }
}

/** 命令超时。处理：使命令失败，不自动重发（除幂等读命令）。 */
export class TimeoutError extends Error {
  constructor(
    readonly command: string,
    readonly timeoutMs: number,
  ) {
    super(`命令 ${command} 超时（${timeoutMs}ms）`);
    this.name = "TimeoutError";
  }
}
