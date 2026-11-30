/**
 * 读取 guard 落盘的写盘提案（docs/rpc-adapter.md §4.2）。
 *
 * 只读、只做窄化：提案是 pi 进程内的 guard 写的，仍按不可信输入处理，
 * `toolCallId` 必须通过白名单校验，避免路径穿越。
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProposalFileSummary, ProposalSummary } from "../../shared/protocol";

/** toolCallId 只允许安全字符；标题来自外部扩展，不能直接拼路径。 */
const SAFE_ID = /^[A-Za-z0-9._-]{1,200}$/;

/** 判断 id 是否可以安全用于文件名。 */
export function isSafeProposalId(toolCallId: string): boolean {
  return SAFE_ID.test(toolCallId) && toolCallId !== "." && toolCallId !== "..";
}

/** 读取提案摘要；文件缺失/损坏返回 null（UI 退化成普通 select）。 */
export async function readProposal(spoolDir: string, toolCallId: string): Promise<ProposalSummary | null> {
  if (!isSafeProposalId(toolCallId)) return null;

  for (const path of await candidatePaths(spoolDir, toolCallId)) {
    try {
      const raw = await readFile(path, "utf8");
      return toSummary(JSON.parse(raw));
    } catch {
      // 换下一个候选路径；全部失败则返回 null。
    }
  }
  return null;
}

/** 候选路径：优先 `<spool>/<session>/<id>.json`，再退回平铺结构。 */
async function candidatePaths(spoolDir: string, toolCallId: string): Promise<string[]> {
  const paths: string[] = [];
  try {
    const entries = await readdir(spoolDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) paths.push(join(spoolDir, entry.name, `${toolCallId}.json`));
    }
  } catch {
    // spool 目录还没创建时按平铺路径尝试。
  }
  paths.push(join(spoolDir, `${toolCallId}.json`));
  return paths;
}

/** 窄化提案 JSON；字段缺失用安全默认值，路径不是字符串则丢弃该文件。 */
function toSummary(value: unknown): ProposalSummary | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.toolName !== "string") return null;

  const files: ProposalFileSummary[] = [];
  if (Array.isArray(obj.files)) {
    for (const raw of obj.files) {
      if (typeof raw !== "object" || raw === null) continue;
      const file = raw as Record<string, unknown>;
      if (typeof file.path !== "string") continue;
      const stats = typeof file.stats === "object" && file.stats !== null ? (file.stats as Record<string, unknown>) : {};
      files.push({
        path: file.path,
        existed: file.existed === true,
        additions: typeof stats.additions === "number" ? stats.additions : 0,
        deletions: typeof stats.deletions === "number" ? stats.deletions : 0,
        ...(stats.approximate === true ? { approximate: true } : {}),
        ...(file.truncated === true ? { truncated: true } : {}),
      });
    }
  }

  return {
    toolName: obj.toolName,
    command: typeof obj.command === "string" ? obj.command : null,
    files,
  };
}
