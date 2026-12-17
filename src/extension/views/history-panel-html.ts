/**
 * 历史 / fork 面板的 HTML（纯函数，便于单测）。
 *
 * 只做当前会话：fork 树与跨会话列表需要额外数据源，后续批次再补；
 * 这里先把"从某条消息分叉、克隆、重命名、导出、压缩"做完整。
 */
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { escapeHtml } from "./diff-panel-html";

export interface HistoryForkItem {
  entryId: string;
  label: string;
}

export interface HistorySessionItem {
  file: string;
  label: string;
  meta: string;
  current: boolean;
}

export interface HistoryPanelData {
  name: string;
  sessionId: string;
  modelName: string;
  messageCount: number;
  forkMessages: HistoryForkItem[];
  /** 最近会话（读取本地 session 目录得到）。 */
  sessions: HistorySessionItem[];
  /** 可视 fork 树（`get_tree` 摊平）。 */
  tree: Array<{ entryId: string; label: string; depth: number; active: boolean }>;
  treeTruncated?: boolean;
}

export interface HistoryPanelHtmlOptions {
  nonce: string;
  cspSource: string;
  locale: Locale;
  data: HistoryPanelData;
}

/** 渲染历史面板。 */
export function renderHistoryPanelHtml(options: HistoryPanelHtmlOptions): string {
  const { nonce, cspSource, locale, data } = options;

  const sessions =
    data.sessions.length === 0
      ? `<p class="muted">${escapeHtml(t(locale, "history.noSessions"))}</p>`
      : `<ul class="forks">${data.sessions
          .map(
            (item) => `<li class="fork">
              <span class="forkText" title="${escapeHtml(item.file)}">${escapeHtml(item.label)}${
                item.current ? ` · ${escapeHtml(t(locale, "history.current"))}` : ""
              }<span class="sessMeta">${escapeHtml(item.meta)}</span></span>
              <button data-action="open-session" data-file="${escapeHtml(item.file)}">${escapeHtml(
                t(locale, "history.open"),
              )}</button>
            </li>`,
          )
          .join("")}</ul>`;

  const tree =
    data.tree.length === 0
      ? `<p class="muted">${escapeHtml(t(locale, "history.treeEmpty"))}</p>`
      : `<ul class="tree">${data.tree
          .map((item) => {
            // depth 来自 RPC：限制为非负整数（T178）
            const depth = Number.isFinite(item.depth)
              ? Math.max(0, Math.min(64, Math.floor(item.depth)))
              : 0;
            return `<li class="treeRow${item.active ? " active" : ""}" style="padding-left:${8 + depth * 14}px">
              <span class="forkText" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
              <button data-action="fork" data-entry="${escapeHtml(item.entryId)}">${escapeHtml(t(locale, "history.fork"))}</button>
            </li>`;
          })
          .join("")}</ul>${
          data.treeTruncated ? `<p class="muted">${escapeHtml(t(locale, "history.treeTruncated"))}</p>` : ""
        }`;

  const forks =
    data.forkMessages.length === 0
      ? `<p class="muted">${escapeHtml(t(locale, "history.noForks"))}</p>`
      : `<ul class="forks">${data.forkMessages
          .map(
            (item) => `<li class="fork">
              <span class="forkText" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
              <button data-action="fork" data-entry="${escapeHtml(item.entryId)}">${escapeHtml(t(locale, "history.fork"))}</button>
            </li>`,
          )
          .join("")}</ul>`;

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; padding: 14px 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
  h1 { margin: 0 0 10px; font-size: 15px; }
  h2 { margin: 18px 0 6px; font-size: 12px; color: var(--vscode-descriptionForeground); font-weight: 600; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .meta code { font-family: var(--vscode-editor-font-family); }
  .row { display: flex; gap: 6px; align-items: center; }
  input { flex: 1 1 auto; min-width: 0; padding: 4px 8px; border-radius: 4px; border: 1px solid var(--vscode-input-border, transparent); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-size: 12px; }
  input:focus { outline: 1px solid var(--vscode-focusBorder); }
  button { padding: 4px 12px; border: none; border-radius: 2px; cursor: pointer; font-size: 12px; user-select: none; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .forks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; max-height: 320px; overflow-y: auto; }
  .fork { display: flex; gap: 8px; align-items: center; padding: 3px 6px; border-radius: 4px; }
  .fork:hover { background: var(--vscode-list-hoverBackground); }
  .tree { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 260px; overflow-y: auto; }
  .treeRow { display: flex; gap: 8px; align-items: center; padding: 2px 6px; border-radius: 4px; border-left: 2px solid transparent; }
  .treeRow:hover { background: var(--vscode-list-hoverBackground); }
  .treeRow.active { border-left-color: var(--vscode-focusBorder); }
  .sessMeta { margin-left: 10px; color: var(--vscode-descriptionForeground); font-size: 10.5px; }
  .forkText { flex: 1 1 auto; min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .note { margin-top: 18px; font-size: 11px; color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
<h1>${escapeHtml(t(locale, "history.title"))}</h1>
<div class="meta">
  <span><code>${escapeHtml(data.sessionId || "—")}</code></span>
  <span>${escapeHtml(data.modelName || "—")}</span>
  <span>${escapeHtml(t(locale, "history.messages", { count: data.messageCount }))}</span>
</div>

<h2>${escapeHtml(t(locale, "history.rename"))}</h2>
<div class="row">
  <input id="name" value="${escapeHtml(data.name)}" placeholder="${escapeHtml(t(locale, "header.session.untitled"))}" />
  <button class="primary" data-action="rename">${escapeHtml(t(locale, "history.rename"))}</button>
</div>

<h2>${escapeHtml(t(locale, "history.tree"))}</h2>
${tree}

<h2>${escapeHtml(t(locale, "history.sessions"))}</h2>
${sessions}

<h2>${escapeHtml(t(locale, "history.forkFrom"))}</h2>
${forks}

<h2>${escapeHtml(t(locale, "history.actions"))}</h2>
<div class="actions">
  <button data-action="clone">${escapeHtml(t(locale, "history.clone"))}</button>
  <button data-action="export">${escapeHtml(t(locale, "history.export"))}</button>
</div>

<h2>${escapeHtml(t(locale, "history.compact"))}</h2>
<div class="row">
  <input id="compact" placeholder="${escapeHtml(t(locale, "history.compactPlaceholder"))}" />
  <button data-action="compact">${escapeHtml(t(locale, "history.compact"))}</button>
</div>

<p class="note">${escapeHtml(t(locale, "history.note"))}</p>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const post = (action, value, entryId, file) => vscode.postMessage({ type: "action", action, value, entryId, file });
  document.querySelectorAll("button[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.action;
      if (action === "rename") post("rename", document.getElementById("name").value);
      else if (action === "compact") post("compact", document.getElementById("compact").value);
      else if (action === "fork") post("fork", "", button.dataset.entry);
      else if (action === "open-session") post("open-session", "", "", button.dataset.file);
      else post(action, "");
    });
  });
  document.getElementById("name").addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") { event.preventDefault(); post("rename", event.target.value); }
  });
</script>
</body>
</html>`;
}
