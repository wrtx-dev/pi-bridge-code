/**
 * 原子写文件：先写同目录临时文件，再 `rename` 覆盖。
 *
 * guard 每次 tool_call 都会重读配置；直接 `writeFile` 会让读者可能看到半截 JSON，
 * 解析失败后退回进程启动时的旧快照（安全开关就"看着关了其实没关"）。
 */
import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";

/**
 * 原子写入 UTF-8 文本。
 *
 * @param path 目标文件（目录必须已存在）
 * @param contents 完整内容
 * @param mode 文件权限，默认 0600
 */
export async function writeFileAtomic(path: string, contents: string, mode = 0o600): Promise<void> {
  // 加随机后缀：同一毫秒内两次写同一路径不能共用临时文件。
  const tmp = `${path}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, contents, { encoding: "utf8", mode });
    await rename(tmp, path);
  } catch (error) {
    // 失败时清掉临时文件，不把半成品留在目录里。
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}
