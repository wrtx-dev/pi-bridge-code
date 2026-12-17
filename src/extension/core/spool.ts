/**
 * 审批提案 spool 的清理（performance.md §1.3、§1.6）。
 *
 * guard 每次 edit/write/bash/other 审批都会落一个 JSON（含 before/after 全文），
 * 这些文件只对"当前这几分钟的审批"有用：
 * - 超过 24h 的一律删除（源码副本不该长期留在 globalStorage）；
 * - 每个会话目录超过 20MB 时按修改时间从旧到新删，直到回到预算内；
 * - 根目录平铺 `*.json`（旧版兼容槽，T152）同样按 24h 与根级聚合 20MB 预算清理；
 * - 删除失败的文件仍计入 kept/bytes（不会因为删不掉就从预算里消失）；
 * - 删除后清掉空目录，避免 approvals 读取时 readdir 一堆空目录。
 *
 * 只在 activate 时跑一次（不常驻定时器，符合性能预算）。
 */
import type { Dirent } from "node:fs";
import { readdir, rmdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { isSafeProposalId } from "./approvals";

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
  /** 注入删除实现（默认 fs.rm）；返回是否真的删掉，测试可用它模拟"删除失败"。 */
  remove?: (path: string) => Promise<boolean>;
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
  const removeFile = options.remove ?? safeRemove;
  let removed = 0;
  let bytes = 0;

  let rootEntries: Dirent[];
  try {
    rootEntries = await readdir(spoolDir, { withFileTypes: true });
  } catch {
    return { removed: 0, bytes: 0 };
  }
  const sessions = rootEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  // 平铺提案（旧版兼容槽，T152）：同时参与 24h 与体积预算清理，否则会永久滞留。
  const flatFiles: Array<{ name: string; path: string; size: number; mtime: number }> = [];
  for (const entry of rootEntries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    // 只清理符合提案 id 白名单的平铺文件，非提案 json 不盲删（T152 复审）。
    if (!isSafeProposalId(entry.name.slice(0, -5))) continue;
    const path = join(spoolDir, entry.name);
    try {
      const info = await stat(path);
      flatFiles.push({ name: entry.name, path, size: info.size, mtime: info.mtimeMs });
    } catch {
      // 读取失败（被删/无权限）：跳过。
    }
  }
  const flatKept: typeof flatFiles = [];
  for (const file of flatFiles) {
    if (now - file.mtime > maxAgeMs) {
      if (await removeFile(file.path)) {
        removed += 1;
        continue;
      }
    }
    flatKept.push(file);
  }
  flatKept.sort((a, b) => a.mtime - b.mtime);
  let flatBytes = flatKept.reduce((sum, file) => sum + file.size, 0);
  for (const file of flatKept) {
    if (flatBytes <= maxBytes) break;
    if (await removeFile(file.path)) {
      removed += 1;
      flatBytes -= file.size;
    }
  }
  bytes += Math.max(0, flatBytes);

  for (const session of sessions) {
    const dir = join(spoolDir, session);
    let files: Array<{ name: string; path: string; size: number; mtime: number }>;
    try {
      // 逐条目 stat：单条失败（并发删除/无权限/断链）只跳过它，不能拖垮整个会话（T152 复审）。
      const entries = await readdir(dir, { withFileTypes: true });
      const stats = await Promise.all(
        entries
          .filter((entry) => entry.isFile())
          .map(async (entry) => {
            const path = join(dir, entry.name);
            try {
              const info = await stat(path);
              return { name: entry.name, path, size: info.size, mtime: info.mtimeMs };
            } catch {
              return null;
            }
          }),
      );
      files = stats.filter((item): item is NonNullable<typeof item> => item !== null);
    } catch {
      continue;
    }

    const kept: typeof files = [];
    for (const file of files) {
      if (now - file.mtime > maxAgeMs) {
        if (await removeFile(file.path)) {
          removed += 1;
          continue;
        }
      }
      // 未超期 或 删除失败：都留在 kept（失败的文件仍计入预算，T152）。
      kept.push(file);
    }

    // 按修改时间从旧到新删，直到回到单会话预算内。
    kept.sort((a, b) => a.mtime - b.mtime);
    let keptBytes = kept.reduce((sum, file) => sum + file.size, 0);
    for (const file of kept) {
      if (keptBytes <= maxBytes) break;
      if (await removeFile(file.path)) {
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
