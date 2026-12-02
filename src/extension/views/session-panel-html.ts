/**
 * 会话信息面板（`/session`）：只读 HTML，纯函数便于单测。
 *
 * 数据全部来自 RPC（get_state / get_session_stats）与宿主进程信息；不推断、不补零。
 */
import { t } from "../../shared/i18n";
import type { ChatState, Locale, SessionStats } from "../../shared/protocol";

export interface SessionPanelData {
  name: string | null;
  file: string | null;
  id: string | null;
  connection: ChatState["connection"];
  model: string;
  thinking: string;
  messages: number;
  pending: number;
  stats: SessionStats | null;
  process: ChatState["process"];
  remote: string | null;
}

/** 转义 HTML 文本。 */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 数字或占位符。 */
function num(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : String(value);
}

export function renderSessionPanelHtml(data: SessionPanelData, cspSource: string, locale: Locale): string {
  const stats = data.stats;
  const rows: Array<[string, string]> = [
    [t(locale, "session.name"), data.name ?? "—"],
    [t(locale, "session.file"), data.file ?? "—"],
    [t(locale, "session.id"), data.id ?? "—"],
    [t(locale, "session.connection"), data.connection],
    [t(locale, "session.model"), data.model],
    [t(locale, "session.thinking"), data.thinking],
    [t(locale, "session.messages"), `${data.messages} · ${t(locale, "session.pending", { count: data.pending })}`],
    [t(locale, "session.tokens"), stats ? `${stats.tokens.input} in / ${stats.tokens.output} out` : "—"],
    [t(locale, "session.cost"), stats ? `$${stats.cost.toFixed(2)}` : "—"],
    [
      t(locale, "session.context"),
      stats?.context ? `${stats.context.tokens ?? "—"}/${stats.context.contextWindow}` : "—",
    ],
    [t(locale, "session.tools"), stats ? num(stats.toolCalls) : "—"],
    [t(locale, "session.process"), `${data.process.pid ?? "—"} · ${data.process.restarts}`],
    [t(locale, "session.remote"), data.remote ?? t(locale, "session.local")],
  ];
  const body = rows
    .map(([key, value]) => `<tr><th>${esc(key)}</th><td>${esc(value)}</td></tr>`)
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline';">
<style>
body{font:12px var(--vscode-font-family);color:var(--vscode-foreground);padding:12px;}
table{border-collapse:collapse;min-width:60%;}
th,td{border:1px solid var(--vscode-panel-border,rgba(128,128,128,.35));padding:4px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere;}
th{background:var(--vscode-editorWidget-background,rgba(128,128,128,.1));font-weight:600;}
</style></head><body><table>${body}</table></body></html>`;
}
