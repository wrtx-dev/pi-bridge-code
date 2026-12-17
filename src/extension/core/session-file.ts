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

/** 第一行最大读取量（T171）：超过后判非法，避免无换行的超大文件把内存吃满。 */
const MAX_HEADER_BYTES = 1024 * 1024;

/** 解析第一行；非法/缺字段返回 null（自动剥 UTF-8 BOM）。 */
export function parseSessionHeader(line: string): SessionFileHeader | null {
  let value: unknown;
  try {
    value = JSON.parse(line.replace(/^\uFEFF/, ""));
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

/** 只读文件头部取第一行（最多 1MB；会话文件可能很大）；读失败/目录/无换行超限返回 null（T171）。 */
export async function readSessionFileHeader(path: string): Promise<SessionFileHeader | null> {
  const { open } = await import("node:fs/promises");
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, "r");
  } catch {
    return null;
  }
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    let foundNewline = false;
    while (total < MAX_HEADER_BYTES) {
      const buffer = Buffer.alloc(Math.min(8192, MAX_HEADER_BYTES - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (bytesRead <= 0) break;
      const slice = buffer.subarray(0, bytesRead);
      const nl = slice.indexOf(0x0a);
      if (nl !== -1) {
        chunks.push(slice.subarray(0, nl));
        foundNewline = true;
        break;
      }
      chunks.push(slice);
      total += bytesRead;
    }
    if (!foundNewline && total >= MAX_HEADER_BYTES) return null;
    const text = Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
    return parseSessionHeader(text);
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** 从完整文件文本取第一行并解析（便于单测）。 */
export function parseSessionFile(text: string): SessionFileHeader | null {
  const cleaned = text.replace(/^\uFEFF/, "");
  const firstLine = cleaned.split("\n", 1)[0] ?? "";
  return parseSessionHeader(firstLine);
}
