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

  it("单条记录超限按 UTF-8 字节计（CJK 不因字符数小而漏判）（T161）", () => {
    const onRecord = vi.fn();
    const errors: string[] = [];
    const decoder = createRecordDecoder(onRecord, {
      maxRecordLength: 16,
      onError: (error) => errors.push(error.message),
    });
    // 字符数 11 < 16，但 UTF-8 字节数 17 > 16：旧字符数判定会放行
    decoder.push('{"t":"中文字"}\n{"ok":1}\n');
    expect(errors[0]).toContain("字节上限");
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onRecord).toHaveBeenCalledWith({ ok: 1 });
  });

  it("消费者抛错不卡住同一 chunk 的后续记录与前缀守卫（T161）", () => {
    const records: unknown[] = [];
    let first = true;
    const decoder = createRecordDecoder((record) => {
      if (first) {
        first = false;
        throw new Error("consumer failed");
      }
      records.push(record);
    });
    expect(() => decoder.push('{"a":1}\n{"b":2}\n')).toThrow("consumer failed");
    // 第一条抛错后，第二条仍被处理（缓冲没有卡住）
    expect(records).toEqual([{ b: 2 }]);
    // 下一次推送仍能正常工作
    decoder.push('{"c":3}\n');
    expect(records).toEqual([{ b: 2 }, { c: 3 }]);
  });

  it("未换行缓冲跨多次 push 也按字节限长（T161）", () => {
    const errors: string[] = [];
    const decoder = createRecordDecoder(() => undefined, {
      maxRecordLength: 12,
      onError: (error) => errors.push(error.message),
    });
    // 每次只有几个字符但字节数已超（中文 3 字节/字）
    decoder.push("中中文");
    decoder.push("中中文");
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("字节");
    // 缓冲已被清空，之后正常行仍能解析
    const seen: unknown[] = [];
    const okDecoder = createRecordDecoder((record) => seen.push(record), { maxRecordLength: 64 });
    okDecoder.push('{"t":"中中文"}');
    okDecoder.push("\n{\"ok\":1}\n");
    expect(seen).toEqual([{ t: "中中文" }, { ok: 1 }]);
  });

  it("同一次 push 同时有协议错误与消费异常：只抛一次且不残留旧错（T161）", () => {
    const records: unknown[] = [];
    let throwOnce = true;
    const decoder = createRecordDecoder(
      (record) => {
        records.push(record);
        if (throwOnce) {
          throwOnce = false;
          throw new Error("consumer failed");
        }
      },
      { maxRecordLength: 16 },
    );
    // 第一条超限（无 onError → pendingError），第二条触发消费异常
    expect(() => decoder.push(`${'x'.repeat(40)}\n{"ok":1}\n`)).toThrow(/上限/);
    expect(records).toEqual([{ ok: 1 }]);
    // 残留的消费异常不会被下一次 push 重复抛出
    decoder.push('{"next":2}\n');
    expect(records).toEqual([{ ok: 1 }, { next: 2 }]);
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
