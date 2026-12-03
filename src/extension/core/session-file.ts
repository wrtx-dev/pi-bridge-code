/**
 * 会话 JSONL 的最小校验（`/import` 用）。
 *
 * pi 的会话文件第一行是 `{"type":"session","version":…,"id":…,"cwd":…}`；
 * 只做"能不能交给 switch_session"的判断，不解析后续消息。
 */

export interface SessionFileHeader {
  id: string;
  cwd: string;
}

/** 解析第一行；非法/缺字段返回 null。 */
export function parseSessionHeader(line: string): SessionFileHeader | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== "session") return null;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const cwd = typeof record.cwd === "string" ? record.cwd.trim() : "";
  if (!id || !cwd) return null;
  return { id, cwd };
}

/** 只读文件前 8KB 取第一行（会话文件可能很大）。 */
export async function readSessionFileHeader(path: string): Promise<SessionFileHeader | null> {
  const { open } = await import("node:fs/promises");
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return parseSessionFile(buffer.subarray(0, bytesRead).toString("utf8"));
  } finally {
    await handle.close();
  }
}

/** 从完整文件文本取第一行并解析（便于单测）。 */
export function parseSessionFile(text: string): SessionFileHeader | null {
  const firstLine = text.split("\n", 1)[0] ?? "";
  return parseSessionHeader(firstLine);
}
