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
