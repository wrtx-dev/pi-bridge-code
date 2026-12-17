/**
 * 读取 guard 落盘的写盘提案（docs/rpc-adapter.md §4.2）。
 *
 * 只读、只做窄化：提案是 pi 进程内的 guard 写的，仍按不可信输入处理，
 * `toolCallId` 必须通过白名单校验，避免路径穿越。
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isSafeId } from "../../shared/safe-id";
import type { ProposalSummary } from "../../shared/protocol";

/** 判断 id 是否可以安全用于文件名（与写入侧共用 shared/safe-id）。 */
export function isSafeProposalId(toolCallId: string): boolean {
  return isSafeId(toolCallId);
}

/** 无 sessionId 时受限扇描的最大会话目录数（超过则放弃，避免 O(会话×文件) IO，T149）。 */
export const MAX_PROPOSAL_SCAN_DIRS = 64;

/** 读取提案摘要；文件缺失/损坏返回 null（UI 退化成普通 select）。 */
export async function readProposal(
  spoolDir: string,
  toolCallId: string,
  sessionId?: string,
): Promise<ProposalSummary | null> {
  const detail = await readProposalDetail(spoolDir, toolCallId, sessionId);
  if (!detail) return null;
  return {
    toolName: detail.toolName,
    command: detail.command,
    ...(detail.reason ? { reason: detail.reason } : {}),
    ...(detail.argsPreview ? { argsPreview: detail.argsPreview } : {}),
    files: detail.files.map((file) => ({
      path: file.path,
      existed: file.existed,
      additions: file.stats?.additions ?? 0,
      deletions: file.stats?.deletions ?? 0,
      ...(file.stats?.approximate ? { approximate: true } : {}),
      ...(file.truncated ? { truncated: true } : {}),
    })),
  };
}

export interface ProposalDetailFile {
  path: string;
  existed: boolean;
  before: string | null;
  after: string | null;
  truncated?: boolean;
  stats?: { additions: number; deletions: number; approximate?: boolean };
}

export interface ProposalDetail {
  toolCallId: string;
  toolName: string;
  command: string | null;
  files: ProposalDetailFile[];
  /** 危险命令的命中规则（T25）。 */
  reason?: string;
  /** MCP / 未知工具的参数摘要（F03）。 */
  argsPreview?: string;
}

/** 读取完整提案（含 before/after），供编辑器区 diff 面板使用。 */
export async function readProposalDetail(
  spoolDir: string,
  toolCallId: string,
  sessionId?: string,
): Promise<ProposalDetail | null> {
  if (!isSafeProposalId(toolCallId)) return null;
  // 明确带了 sessionId：只认它自己的目录；非法 id 直接失败（fail-closed，不回退扫描，T149）。
  if (sessionId !== undefined) {
    if (!isSafeProposalId(sessionId)) return null;
    return readProposalFile(join(spoolDir, sessionId, `${toolCallId}.json`), toolCallId);
  }
  // 无 sessionId（身份未就绪/旧调用）：先查平铺；再扫各会话目录，但只接受严格匹配且全池唯一的结果。
  // 多个会话同名时返回 null（宁可不显示 diff，也不张冠李戴读别人的提案，T149）。
  const flat = await readProposalFile(join(spoolDir, `${toolCallId}.json`), toolCallId);
  if (flat) return flat;
  const matches: ProposalDetail[] = [];
  let scanned = 0;
  try {
    const entries = await readdir(spoolDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSafeProposalId(entry.name)) continue;
      scanned += 1;
      if (scanned > MAX_PROPOSAL_SCAN_DIRS) return null;
      const found = await readProposalFile(join(spoolDir, entry.name, `${toolCallId}.json`), toolCallId);
      if (found) matches.push(found);
    }
  } catch {
    return null;
  }
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** 读单个提案文件并窄化；toolCallId 必须严格匹配（缺 id 的旧提案不再盲信，T149）。 */
async function readProposalFile(path: string, toolCallId: string): Promise<ProposalDetail | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    const detail = toDetail(parsed);
    return detail?.toolCallId === toolCallId ? detail : null;
  } catch {
    return null;
  }
}

/** 窄化完整提案；只保留渲染 diff 需要的字段。 */
function toDetail(value: unknown): ProposalDetail | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.toolName !== "string") return null;

  const files: ProposalDetailFile[] = [];
  if (Array.isArray(obj.files)) {
    for (const raw of obj.files) {
      if (typeof raw !== "object" || raw === null) continue;
      const file = raw as Record<string, unknown>;
      if (typeof file.path !== "string") continue;
      const rawStats = typeof file.stats === "object" && file.stats !== null ? (file.stats as Record<string, unknown>) : null;
      files.push({
        path: file.path,
        existed: file.existed === true,
        before: typeof file.before === "string" ? file.before : null,
        after: typeof file.after === "string" ? file.after : null,
        ...(file.truncated === true ? { truncated: true } : {}),
        ...(rawStats
          ? {
              stats: {
                additions: typeof rawStats.additions === "number" ? rawStats.additions : 0,
                deletions: typeof rawStats.deletions === "number" ? rawStats.deletions : 0,
                ...(rawStats.approximate === true ? { approximate: true } : {}),
              },
            }
          : {}),
      });
    }
  }

  return {
    toolCallId: typeof obj.toolCallId === "string" ? obj.toolCallId : "",
    toolName: obj.toolName,
    command: typeof obj.command === "string" ? obj.command : null,
    ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
    ...(typeof obj.argsPreview === "string" ? { argsPreview: obj.argsPreview } : {}),
    files,
  };
}

