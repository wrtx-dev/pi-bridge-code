/**
 * 协议帧解析：把 pi 的 stdout 字节流切分成记录。
 *
 * 只按 LF(0x0A) 切分，并剥掉可选的 CR。**禁止**使用 readline：
 * 它会把 U+2028 / U+2029 当作行分隔符，而这两个字符在 JSON 字符串里合法，
 * 一旦被拆帧就是协议失步（docs/rpc-adapter.md §11 铁律 1）。
 */
import { ProtocolError } from "./errors";

export { ProtocolError };

export interface RecordDecoder {
  /** 喂入一个 chunk（字符串或字节）；跨 chunk 的行会被拼起来。 */
  push(chunk: Uint8Array | string): void;
  /** 丢弃未完成的半行；进程重启或 dispose 时调用。 */
  reset(): void;
}

export interface RecordDecoderOptions {
  /** 单条记录上限（字节，默认 64MB，performance.md §1.6）；UTF-8 字节数按实际编码计（T161）。 */
  maxRecordLength?: number;
  /** 解析失败时的回调；不传则直接抛 ProtocolError。 */
  onError?: (error: ProtocolError, line: string) => void;
}

const DEFAULT_MAX_RECORD_LENGTH = 64 * 1024 * 1024;

/** UTF-8 字节数（不创建 Buffer 副本：Buffer.byteLength 只计数）。 */
function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * 创建帧解码器。
 *
 * 用 TextDecoder 的流式解码，避免多字节 UTF-8 字符被 chunk 边界切开。
 *
 * @param onRecord 每解析出一条完整记录调用一次
 * @param options 上限与错误处理
 * @returns push / reset
 */
export function createRecordDecoder(
  onRecord: (record: unknown) => void,
  options: RecordDecoderOptions = {},
): RecordDecoder {
  const maxRecordLength = options.maxRecordLength ?? DEFAULT_MAX_RECORD_LENGTH;
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let pendingError: ProtocolError | null = null;
  let consumerError: unknown = null;
  let consumerFailed = false;

  // 解码失败的记录不应该让整个流永久停摆：调用方可通过 onError 决定重启进程，
  // 未提供时把错误抛给调用栈（单测与严格场景）。
  const report = (error: ProtocolError, line: string): void => {
    if (options.onError) options.onError(error, line);
    else pendingError = error;
  };

  return {
    push(chunk) {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
        let line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line.length === 0) continue;

        // 按 UTF-8 字节计（CJK/emoji 实际字节可达字符数的 3 倍，T161）。
        if (utf8Bytes(line) > maxRecordLength) {
          report(new ProtocolError(`单条记录超过 ${maxRecordLength} 字节上限，判定协议失步`), "");
          continue;
        }

        let record: unknown;
        try {
          record = JSON.parse(line) as unknown;
        } catch (error) {
          report(new ProtocolError(`JSON 解析失败: ${(error as Error).message}`), line);
          continue;
        }
        // 消费者的业务异常仍要向上冒泡（不能伪装成输入损坏）；但先把本 chunk 剩余行与
        // 超限守卫跑完，避免一次挖错就把已缓冲的完整记录卡在 buffer 里（T161）。
        try {
          onRecord(record);
        } catch (error) {
          if (!consumerFailed) {
            consumerFailed = true;
            consumerError = error;
          }
        }
      }

      // 一直没有换行时缓冲会无限增长：同样按字节上限判定失步，避免 OOM。
      // 字符数 > 上限时字节必超；否则只在可能超限（chars > max/3）时才做一次计数。
      if (
        buffer.length > maxRecordLength ||
        (buffer.length > maxRecordLength / 3 && utf8Bytes(buffer) > maxRecordLength)
      ) {
        report(new ProtocolError(`未收到换行且缓冲超过 ${maxRecordLength} 字节，判定协议失步`), "");
        buffer = "";
      }

      // 两个错误都要取走并清状态：不能一次 push 抛一个、下一次再抛残留的旧错（T161 复审）。
      const protocolFailure = pendingError;
      pendingError = null;
      const consumerFailure = consumerError;
      consumerError = null;
      const hadConsumerFailure = consumerFailed;
      consumerFailed = false;
      if (protocolFailure) throw protocolFailure;
      if (hadConsumerFailure) throw consumerFailure;
    },
    reset() {
      buffer = "";
      pendingError = null;
      consumerError = null;
      consumerFailed = false;
      // 重置解码器内部状态，避免上一个进程的半个字符污染下一个进程。
      decoder.decode();
    },
  };
}

/**
 * 编码一条记录：一次写出整条 `JSON.stringify(obj) + "\n"`。
 *
 * 不在这里做 backpressure——写入方（RpcChannel）负责在 `write()` 返回 false 时等 drain。
 */
export function encodeRecord(record: unknown): string {
  return `${JSON.stringify(record)}\n`;
}
