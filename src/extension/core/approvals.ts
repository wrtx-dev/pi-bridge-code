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

  for (const path of await candidatePaths(spoolDir, toolCallId, sessionId)) {
    try {
      const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
      const detail = toDetail(parsed);
      // scoped 必须严格匹配；unscoped 兼容旧提案（允许缺 id）。
      const matches = sessionId
        ? detail?.toolCallId === toolCallId
        : Boolean(detail && (!detail.toolCallId || detail.toolCallId === toolCallId));
      if (detail && matches) return detail;
    } catch {
      // 换下一个候选路径；全部失败则返回 null。
    }
  }
  return null;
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

/**
 * 候选路径：知道 sessionId 时只查自己的目录（避免跨会话同 id 串提案）；
 * 不知道时退回全局扫描（旧调用/测试兼容）。
 */
async function candidatePaths(spoolDir: string, toolCallId: string, sessionId?: string): Promise<string[]> {
  // 有 sessionId 时只查它自己的目录，不再回退平铺/别的会话。
  if (sessionId && isSafeProposalId(sessionId)) {
    return [join(spoolDir, sessionId, `${toolCallId}.json`)];
  }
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
