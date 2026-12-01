/** 文件名安全白名单：guard 提案的 sessionId / toolCallId 都必须是这个形状。 */
const SAFE_ID = /^[A-Za-z0-9._-]{1,200}$/;

/** 判断 id 是否可以安全用作单级路径（拒绝 `.` / `..` 与路径分隔符）。 */
export function isSafeId(value: string): boolean {
  return SAFE_ID.test(value) && value !== "." && value !== "..";
}
