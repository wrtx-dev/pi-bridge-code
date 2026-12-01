/**
 * 提案落盘路径：写入侧与读取侧共用同一套 id 白名单（R2-12）。
 *
 * `relativePath` 形如 `<sessionId>/<toolCallId>.json`；任何一段不合法都退化到
 * 安全默认值，绝不让外部字段把路径带出 spool 目录。
 */
import { join } from "node:path";
import { isSafeId } from "../shared/safe-id";

/**
 * 把逻辑相对路径映射到 spool 下的绝对路径。
 *
 * @param root spool 根目录（来自 guard 配置）
 * @param relativePath guard-core 传入的 `<sessionId>/<toolCallId>.json`
 */
export function safeProposalPath(root: string, relativePath: string): string {
  const segments = relativePath.split(/[\\/]+/).filter((segment) => segment.length > 0);
  const rawSession = segments.length > 1 ? (segments[0] ?? "") : "session";
  const session = isSafeId(rawSession) ? rawSession : "session";
  const rawFile = segments[segments.length - 1] ?? "proposal.json";
  const file = isSafeId(rawFile) ? rawFile : "proposal.json";
  return join(root, session, file);
}
