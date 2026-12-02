/**
 * 审批提案 spool 的清理（performance.md §1.3、§1.6）。
 *
 * guard 每次 edit/write/bash/other 审批都会落一个 JSON（含 before/after 全文），
 * 这些文件只对"当前这几分钟的审批"有用：
 * - 超过 24h 的一律删除（源码副本不该长期留在 globalStorage）；
 * - 每个会话目录超过 20MB 时按修改时间从旧到新删，直到回到预算内；
 * - 删除后清掉空目录，避免 approvals 读取时 readdir 一堆空目录。
 *
 * 只在 activate 时跑一次（不常驻定时器，符合性能预算）。
 */
import { readdir, rmdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** 默认保留时长：24h（与 UI 文案、performance.md 一致）。 */
export const SPOOL_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

/** 单会话目录的体积上限：20MB。 */
export const SPOOL_MAX_BYTES_PER_SESSION = 20 * 1024 * 1024;

export interface PruneResult {
  removed: number;
  /** 清理后仍占用的字节数。 */
  bytes: number;
}

export interface PruneOptions {
  maxAgeMs?: number;
  maxBytesPerSession?: number;
  /** 注入时钟便于测试。 */
  now?: number;
}

/**
 * 清理 spool。
 *
 * 不抛错：目录不存在、单个文件被占用等情况都跳过，清理失败不应该影响激活。
 */
export async function pruneProposalSpool(spoolDir: string, options: PruneOptions = {}): Promise<PruneResult> {
  const maxAgeMs = options.maxAgeMs ?? SPOOL_MAX_AGE_MS;
  const maxBytes = options.maxBytesPerSession ?? SPOOL_MAX_BYTES_PER_SESSION;
  const now = options.now ?? Date.now();
  let removed = 0;
  let bytes = 0;

  let sessions: string[];
  try {
    sessions = (await readdir(spoolDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return { removed: 0, bytes: 0 };
  }

  for (const session of sessions) {
    const dir = join(spoolDir, session);
    let files: Array<{ name: string; path: string; size: number; mtime: number }>;
    try {
      files = await Promise.all(
        (await readdir(dir)).map(async (name) => {
          const path = join(dir, name);
          const info = await stat(path);
          return { name, path, size: info.size, mtime: info.mtimeMs };
        }),
      );
    } catch {
      continue;
    }

    const kept: typeof files = [];
    for (const file of files) {
      if (now - file.mtime > maxAgeMs) {
        if (await safeRemove(file.path)) removed += 1;
      } else {
        kept.push(file);
      }
    }

    // 按修改时间从旧到新删，直到回到单会话预算内。
    kept.sort((a, b) => a.mtime - b.mtime);
    let keptBytes = kept.reduce((sum, file) => sum + file.size, 0);
    for (const file of kept) {
      if (keptBytes <= maxBytes) break;
      if (await safeRemove(file.path)) {
        removed += 1;
        keptBytes -= file.size;
      }
    }
    bytes += Math.max(0, keptBytes);

    // 空目录没有价值：approvals 读取时只看有文件的目录。
    if (keptBytes === 0) await safeRemoveDir(dir);
  }

  return { removed, bytes };
}

/** 删除单个文件；只有确实删掉了才返回 true（不存在/被占用返回 false）。 */
async function safeRemove(path: string): Promise<boolean> {
  try {
    await rm(path);
    return true;
  } catch {
    return false;
  }
}

/** 只删空目录（`rmdir` 语义；非空会失败并忽略）。 */
async function safeRemoveDir(path: string): Promise<void> {
  try {
    await rmdir(path);
  } catch {
    // 非空或已删除：保持原状。
  }
}
