/**
 * 编辑器区面板（diff / editor）的消息归属与脚本字面量工具（T138）。
 *
 * 面板是复用的：同一 webview 可以换页加载另一条提案/请求。若消息体不带请求 id，
 * 旧页面迟到的「Apply」会被宿主的可变 currentId 当成对新请求的批准。
 */

/** 消息是否属于当前请求；非对象、不带 id 或 id 不匹配一律丢弃。 */
export function panelMessageMatches(currentId: string | null, payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) return false;
  const dialogId = (payload as { dialogId?: unknown }).dialogId;
  return typeof currentId === "string" && currentId.length > 0 && dialogId === currentId;
}

/** 把字符串安全嵌入 `<script>` 内的 JS 字面量（转义 `</script>` 与行分隔符）。 */
export function scriptJson(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
