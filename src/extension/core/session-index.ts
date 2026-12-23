/**
 * 本地会话索引：扫描 pi 的 session 目录，给历史面板列会话。
 *
 * RPC 没有"列出所有会话"的命令，只能读文件（docs/sessions.md 的存储布局：
 * `<sessionDir>/<encoded-cwd>/<timestamp>_<id>.jsonl`）。这里只读元信息，
 * 不修改 pi 的会话文件。
 */
import { open, readdir, realpath, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { isVscodeContextOnly, stripVscodeContext } from "./transcript";

export interface SessionSummary {
  file: string;
  id: string;
  cwd: string;
  name: string;
  model: string;
  modifiedAt: number;
  messages: number;
  /** 扫描到的 assistant usage 汇总；文件过大时为 null。 */
  tokens: number | null;
  isCurrent: boolean;
  /** 第一条用户消息摘要（无命名的会话用它做标题）。 */
  firstUserMessage: string;
}

/** 只解析元信息；单文件超过该大小只读头部，不算 token。 */
const MAX_PARSE_BYTES = 2 * 1024 * 1024;

/**
 * 只读文件头部（最多 MAX_PARSE_BYTES，优先切在换行处）。
 *
 * 不能先 `readFile` 再切片：整文件进内存会让 20MB 会话吃掉 40MB+ 堆，
 * 而 listSessions 会在新建会话/打开历史面板时连续读 20–30 个文件。
 * 截断点优先回退到最后一个 LF，避免把 UTF-8 多字节字符切成两半（R3-5）。
 */
export async function readHead(file: string, size: number): Promise<string> {
  const length = Math.min(size, MAX_PARSE_BYTES);
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    let end = bytesRead;
    if (size > MAX_PARSE_BYTES) {
      const newline = buffer.lastIndexOf(0x0a, bytesRead - 1);
      if (newline >= 0) end = newline + 1;
    }
    const slice = buffer.subarray(0, end);
    // 截断时用 StringDecoder：不完整的尾部字节会被丢弃，而不是产生 U+FFFD。
    return size > MAX_PARSE_BYTES ? new StringDecoder("utf8").write(slice) : slice.toString("utf8");
  } finally {
    await handle.close();
  }
}

/** 只读会话文件首行（session 头）以快速判断 cwd；避免过滤时把全部大文件都读进内存。 */
async function readFirstLine(file: string, size: number): Promise<string> {
  const length = Math.min(size, 8192);
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    const slice = buffer.subarray(0, bytesRead);
    const newline = slice.indexOf(0x0a);
    return (newline >= 0 ? slice.subarray(0, newline) : slice).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** 从 session 头行提取 cwd；不是合法 session 记录或没有 cwd 时返回 null。 */
function headerCwd(line: string): string | null {
  try {
    const record = JSON.parse(line) as Record<string, unknown> | null;
    if (!record || record.type !== "session" || typeof record.cwd !== "string") return null;
    return record.cwd;
  } catch {
    return null;
  }
}

interface ParsedSession {
  id: string;
  cwd: string;
  name: string;
  model: string;
  messages: number;
  tokens: number | null;
  firstUserMessage: string;
}

/**
 * 解析一个 session JSONL 的内容（纯函数，便于单测）。
 *
 * @param content 文件内容；过大时由调用方传入截断后的头部
 * @param complete 内容是否完整（false 时 tokens 为 null）
 */
export function parseSessionFile(content: string, complete = true): ParsedSession {
  let id = "";
  let cwd = "";
  let name = "";
  let model = "";
  let messages = 0;
  let tokens = 0;
  let firstUserMessage = "";

  for (const line of content.split("\n")) {
    if (line.trim().length === 0) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof record !== "object" || record === null) continue;
    const entry = record as Record<string, unknown>;

    if (entry.type === "session") {
      if (typeof entry.id === "string") id = entry.id;
      if (typeof entry.cwd === "string") cwd = entry.cwd;
      continue;
    }
    // 会话名只认 pi 的命名条目（session_info），不能拿其它条目的 name 字段覆盖（T151）；
    // 后面的 session_info（含空串/null）覆盖前面的，支持“清除名字”。
    if (entry.type === "session_info") {
      name = typeof entry.name === "string" ? entry.name.trim() : "";
    }
    if (entry.type === "model_change" && typeof entry.modelId === "string") model = entry.modelId;

    const message = typeof entry.message === "object" && entry.message !== null ? (entry.message as Record<string, unknown>) : null;
    if (!message) continue;
    if (message.role === "user") {
      messages += 1;
      if (firstUserMessage.length === 0 && typeof message.content !== "undefined") {
        const content = message.content;
        const text =
          typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content
                  .map((block) => {
                    const item = typeof block === "object" && block !== null ? (block as Record<string, unknown>) : null;
                    return item && item.type === "text" && typeof item.text === "string" ? item.text : "";
                  })
                  .filter(Boolean)
                  .join(" ")
              : "";
        // 剥掉每轮注入的 <vscode_context> 摘要块（否则标题里会带本地诊断/路径）；
        // 只有注入块、没有正文的消息不作标题，继续找下一条（T151）。
        const stripped = isVscodeContextOnly(text) ? "" : stripVscodeContext(text);
        const title = [...stripped.replace(/\s+/g, " ").trim()].slice(0, 80).join("");
        if (title.length > 0) firstUserMessage = title;
      }
    }
    if (message.role === "assistant") {
      messages += 1;
      if (typeof message.model === "string" && message.model.length > 0) model = message.model;
      const usage = typeof message.usage === "object" && message.usage !== null ? (message.usage as Record<string, unknown>) : null;
      if (usage && typeof usage.totalTokens === "number") tokens += usage.totalTokens;
    }
  }

  return { id, cwd, name, model, messages, tokens: complete ? tokens : null, firstUserMessage };
}

/** 词法归一化 cwd（尾斜杠、`..`、Windows 大小写）。 */
function lexicalCwd(value: string): string {
  const normalized = resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** 真实路径归一化；路径不存在或无权访问时回退词法归一化。 */
async function canonicalCwd(value: string): Promise<string> {
  try {
    return lexicalCwd(await realpath(value));
  } catch {
    return lexicalCwd(value);
  }
}

/**
 * 判断会话头 cwd 是否匹配目标（词法或真实路径任一相等）。
 *
 * 工作区路径可能含符号链接（如 macOS `/tmp` -> `/private/tmp`），pi 写入的 cwd 可能是另一形状；
 * 仅在词法不等时才对候选做 realpath，并按词法值缓存，避免重复系统调用。
 */
async function cwdMatches(
  raw: string,
  wantedLex: string,
  wantedReal: string,
  cache: Map<string, string>,
): Promise<boolean> {
  const lex = lexicalCwd(raw);
  if (lex === wantedLex) return true;
  let real = cache.get(lex);
  if (real === undefined) {
    real = await canonicalCwd(raw);
    cache.set(lex, real);
  }
  return real === wantedReal;
}

/**
 * 列出最近会话；按 mtime 倒序，最多 `limit` 条。
 *
 * `cwd` 过滤必须在截断之前执行：先取全局 top-N 再筛选，其它目录的新会话
 * 会把当前目录的历史挤出结果集（T247）。
 */
export async function listSessions(options: {
  root: string;
  currentFile?: string | null;
  cwd?: string;
  limit?: number;
}): Promise<SessionSummary[]> {
  const limit = options.limit ?? 30;
  const wantedRaw = options.cwd?.trim() ?? "";
  const wantedLex = wantedRaw ? lexicalCwd(wantedRaw) : null;
  const wantedReal = wantedRaw ? await canonicalCwd(wantedRaw) : null;
  const realpathCache = new Map<string, string>();
  const files: Array<{ file: string; modifiedAt: number; size: number }> = [];

  let dirs: string[];
  try {
    const entries = await readdir(options.root, { withFileTypes: true });
    dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => join(options.root, entry.name));
  } catch {
    return [];
  }

  for (const dir of dirs) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const file = join(dir, name);
      try {
        const info = await stat(file);
        files.push({ file, modifiedAt: info.mtimeMs, size: info.size });
      } catch {
        // 文件可能刚好被删除，跳过。
      }
    }
  }

  files.sort((a, b) => b.modifiedAt - a.modifiedAt);
  const summaries: SessionSummary[] = [];
  for (const candidate of files) {
    if (summaries.length >= limit) break;
    if (wantedLex && wantedReal) {
      try {
        const cwd = headerCwd(await readFirstLine(candidate.file, candidate.size));
        if (cwd && !(await cwdMatches(cwd, wantedLex, wantedReal, realpathCache))) continue;
      } catch {
        // 头部读取失败交由下面的 readHead 统一跳过。
      }
    }
    let content = "";
    try {
      content = await readHead(candidate.file, candidate.size);
    } catch {
      continue;
    }
    const parsed = parseSessionFile(content, candidate.size <= MAX_PARSE_BYTES);
    // 指定 cwd 时必须确实匹配：无 cwd / 损坏头部不算当前目录，
    // 否则它们会占满 limit 把真实历史挤掉（T247/T250）。
    if (wantedLex && wantedReal) {
      if (!parsed.cwd || !(await cwdMatches(parsed.cwd, wantedLex, wantedReal, realpathCache))) {
        continue;
      }
    }
    summaries.push({
      file: candidate.file,
      id: parsed.id || basename(candidate.file),
      cwd: parsed.cwd,
      name: parsed.name,
      model: parsed.model,
      modifiedAt: candidate.modifiedAt,
      messages: parsed.messages,
      tokens: parsed.tokens,
      isCurrent: options.currentFile === candidate.file,
      firstUserMessage: parsed.firstUserMessage,
    });
  }
  return summaries;
}
