import { describe, expect, it, vi } from "vitest";
import { createRecordDecoder, encodeRecord, ProtocolError } from "../src/extension/rpc/framing";

describe("createRecordDecoder", () => {
  it("跨 chunk 拼接多字节 UTF-8 字符", () => {
    const records: unknown[] = [];
    const decoder = createRecordDecoder((record) => records.push(record));
    const bytes = new TextEncoder().encode('{"text":"中文"}\n{"n":2}\n');

    // 逐字节喂入：最容易把多字节字符切开的场景。
    for (const byte of bytes) decoder.push(new Uint8Array([byte]));

    expect(records).toEqual([{ text: "中文" }, { n: 2 }]);
  });

  it("只按 LF 切分：U+2028 / U+2029 不拆帧", () => {
    const records: unknown[] = [];
    const decoder = createRecordDecoder((record) => records.push(record));

    decoder.push('{"text":"a\u2028b\u2029c"}\n{"next":true}\n');

    expect(records).toEqual([{ text: "a\u2028b\u2029c" }, { next: true }]);
  });

  it("接受 CRLF 行尾", () => {
    const records: unknown[] = [];
    const decoder = createRecordDecoder((record) => records.push(record));

    decoder.push('{"a":1}\r\n{"b":2}\r\n');

    expect(records).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("忽略空行", () => {
    const records: unknown[] = [];
    const decoder = createRecordDecoder((record) => records.push(record));

    decoder.push('\n\n{"a":1}\n\n');

    expect(records).toEqual([{ a: 1 }]);
  });

  it("解析失败时走 onError，不中断后续记录", () => {
    const records: unknown[] = [];
    const errors: string[] = [];
    const decoder = createRecordDecoder((record) => records.push(record), {
      onError: (error, line) => errors.push(`${error.name}:${line}`),
    });

    decoder.push('{"broken":\n{"ok":true}\n');

    expect(records).toEqual([{ ok: true }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("ProtocolError");
  });

  it("没有 onError 时抛 ProtocolError", () => {
    const decoder = createRecordDecoder(() => undefined);
    expect(() => decoder.push("not json\n")).toThrow(ProtocolError);
  });

  it("不把消费者回调异常误报成 JSON 解析错误", () => {
    const failure = new Error("consumer failed");
    const onError = vi.fn();
    const decoder = createRecordDecoder(() => {
      throw failure;
    }, { onError });

    expect(() => decoder.push('{"ok":true}\n')).toThrow(failure);
    expect(onError).not.toHaveBeenCalled();
  });

  it("单条记录超限时判定协议失步", () => {
    const onRecord = vi.fn();
    const errors: string[] = [];
    const decoder = createRecordDecoder(onRecord, {
      maxRecordLength: 16,
      onError: (error) => errors.push(error.message),
    });

    decoder.push(`{"payload":"${"x".repeat(64)}"}\n{"ok":1}\n`);

    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(errors[0]).toContain("上限");
  });

  it("reset 丢弃未完成的半行", () => {
    const records: unknown[] = [];
    const decoder = createRecordDecoder((record) => records.push(record));

    decoder.push('{"half":');
    decoder.reset();
    decoder.push('{"whole":true}\n');

    expect(records).toEqual([{ whole: true }]);
  });
});

describe("encodeRecord", () => {
  it("一次写出一条完整记录并带换行", () => {
    expect(encodeRecord({ type: "prompt", message: "hi" })).toBe('{"type":"prompt","message":"hi"}\n');
  });

  it("字符串里的 U+2028 原样保留", () => {
    expect(encodeRecord({ text: "a\u2028b" })).toContain("\u2028");
  });
});
