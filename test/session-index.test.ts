import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listSessions, parseSessionFile, readHead } from "../src/extension/core/session-index";

const dirs: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-bridge-sessions-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** 造一个最小的 session JSONL。 */
function sessionFile(id: string, cwd: string, tokens: number, name?: string): string {
  const lines = [
    JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-01-01T00:00:00.000Z", cwd }),
    JSON.stringify({ type: "model_change", provider: "p", modelId: "test-model" }),
    ...(name ? [JSON.stringify({ type: "session_info", name })] : []),
    JSON.stringify({
      type: "message",
      message: { role: "user", content: "hi", timestamp: 1 },
    }),
    JSON.stringify({
      type: "message",
      message: {
        role: "assistant",
        content: [],
        model: "test-model",
        usage: { totalTokens: tokens },
        timestamp: 2,
      },
    }),
  ];
  return `${lines.join("\n")}\n`;
}

describe("parseSessionFile", () => {
  it("会话名只取 session_info，不被其它条目的 name 覆盖；标题剥掉注入的 vscode_context（T151）", () => {
    const content = [
      JSON.stringify({ type: "session", version: 3, id: "s-1", cwd: "/work" }),
      JSON.stringify({ type: "session_info", name: "真实会话名" }),
      JSON.stringify({ type: "custom", name: "伪造的名字" }),
      JSON.stringify({
        type: "message",
        message: {
          role: "user",
          content: '<vscode_context source="pi-bridge">\ndiagnostics: 3 errors\n</vscode_context>\n\n真实问题是什么',
          timestamp: 1,
        },
      }),
      JSON.stringify({
        type: "message",
        message: { role: "user", content: "第二条", timestamp: 2 },
      }),
    ].join("\n");
    const parsed = parseSessionFile(content);
    expect(parsed.name).toBe("真实会话名");
    expect(parsed.firstUserMessage).toBe("真实问题是什么");
    expect(parsed.firstUserMessage).not.toContain("diagnostics");
  });

  it("只有注入块的消息不作为标题（T151）", () => {
    const content = [
      JSON.stringify({ type: "session", version: 3, id: "s-2", cwd: "/work" }),
      JSON.stringify({
        type: "message",
        message: {
          role: "user",
          content: '<vscode_context source="pi-bridge">\ndiagnostics: 1 error\n</vscode_context>',
          timestamp: 1,
        },
      }),
      JSON.stringify({
        type: "message",
        message: { role: "user", content: "真正的问题", timestamp: 2 },
      }),
    ].join("\n");
    const parsed = parseSessionFile(content);
    expect(parsed.firstUserMessage).toBe("真正的问题");
  });

  it("名字被后一条 session_info 清空；其它类型条目的 name 不生效；外来的 vscode_context 不当注入（T151）", () => {
    const content = [
      JSON.stringify({ type: "session", version: 3, id: "s-3", cwd: "/work" }),
      JSON.stringify({ type: "session_info", name: "旧名字" }),
      JSON.stringify({ type: "session_info", name: "" }),
      JSON.stringify({ type: "custom", name: "伪造" }),
      JSON.stringify({
        type: "message",
        message: {
          role: "user",
          content: [{ type: "text", text: "<vscode_context source=\"other\">正文" }],
          timestamp: 1,
        },
      }),
    ].join("\n");
    const parsed = parseSessionFile(content);
    expect(parsed.name).toBe("");
    // 外来同名标签 / 非注入文本不是我们的摘要块，标题保留
    expect(parsed.firstUserMessage).toContain("<vscode_context source=\"other\">");
  });

  it("数组内容的消息里带注入块也会被剥离（T151）", () => {
    const content = [
      JSON.stringify({ type: "session", version: 3, id: "s-4", cwd: "/work" }),
      JSON.stringify({
        type: "message",
        message: {
          role: "user",
          content: [
            { type: "text", text: '<vscode_context source="pi-bridge">\ndiagnostics: 2 warnings\n</vscode_context>\n\n数组里的问题' },
          ],
          timestamp: 1,
        },
      }),
    ].join("\n");
    expect(parseSessionFile(content).firstUserMessage).toBe("数组里的问题");
  });

  it("读出 id/cwd/name/model/消息数与 token 汇总", () => {
    const parsed = parseSessionFile(sessionFile("s1", "/work/repo", 1200, "my session"));
    expect(parsed).toEqual({
      id: "s1",
      cwd: "/work/repo",
      name: "my session",
      model: "test-model",
      messages: 2,
      tokens: 1200,
      firstUserMessage: "hi",
    });
  });

  it("内容不完整时 tokens 为 null", () => {
    const parsed = parseSessionFile(sessionFile("s1", "/w", 100), false);
    expect(parsed.tokens).toBeNull();
    expect(parsed.id).toBe("s1");
  });

  it("损坏的行被跳过，不影响其他元信息", () => {
    const parsed = parseSessionFile(`{"type":"session","id":"s2","cwd":"/w"}\nnot json\n`);
    expect(parsed.id).toBe("s2");
  });
});

describe("readHead", () => {
  it("超过上限时优先切在换行，不产生替换字符", async () => {
    const dir = await tempRoot();
    const file = join(dir, "large.jsonl");
    const prefix = Buffer.from('{"type":"session","id":"s1","cwd":"/w"}');
    const max = 2 * 1024 * 1024;
    // 让 3 字节汉字跨过 2MB 边界，且头部没有换行。
    const filler = Buffer.alloc(max - prefix.length - 1, 0x61);
    const crossing = Buffer.from("中");
    const tail = Buffer.alloc(1024, 0x62);
    await writeFile(file, Buffer.concat([prefix, filler, crossing, tail]));

    const text = await readHead(file, prefix.length + filler.length + crossing.length + tail.length);
    expect(text).toContain('"id":"s1"');
    expect(text).not.toContain("\uFFFD");
  });

  it("小文件完整读出", async () => {
    const dir = await tempRoot();
    const file = join(dir, "small.jsonl");
    await writeFile(file, "line1\nline2\n");
    await expect(readHead(file, 12)).resolves.toBe("line1\nline2\n");
  });
});

describe("listSessions", () => {
  it("按 mtime 倒序、标记当前会话、限制条数", async () => {
    const root = await tempRoot();
    const dir = join(root, "--work-repo--");
    await mkdir(dir, { recursive: true });

    await writeFile(join(dir, "older.jsonl"), sessionFile("old", "/work/repo", 100));
    await writeFile(join(dir, "newer.jsonl"), sessionFile("new", "/work/repo", 200, "named"));
    const past = new Date(Date.now() - 60_000);
    await utimes(join(dir, "older.jsonl"), past, past);

    const sessions = await listSessions({ root, currentFile: join(dir, "newer.jsonl"), limit: 10 });
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ id: "new", name: "named", model: "test-model", tokens: 200, isCurrent: true });
    expect(sessions[1]).toMatchObject({ id: "old", isCurrent: false });

    const limited = await listSessions({ root, limit: 1 });
    expect(limited).toHaveLength(1);
  });

  it("超大文件只读头部：元信息可读，tokens 为 null", async () => {
    const root = await tempRoot();
    const dir = join(root, "--work-repo--");
    await mkdir(dir, { recursive: true });

    const head = sessionFile("big", "/work/repo", 999);
    const padding = `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "x".repeat(1024) }] } })}\n`.repeat(2600);
    await writeFile(join(dir, "big.jsonl"), head + padding);

    const sessions = await listSessions({ root, limit: 5 });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: "big", cwd: "/work/repo", tokens: null });
  });

  it("目录不存在时返回空数组", async () => {
    await expect(listSessions({ root: "/definitely/not/here" })).resolves.toEqual([]);
  });
});
