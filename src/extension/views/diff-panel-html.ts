/**
 * Diff 面板的 HTML（纯函数，便于单测）。
 *
 * 内容全部转义；CSP 只放行 nonce 脚本与内联样式（面板是独立的 webview 页面，
 * 不复用侧边栏的 React 产物）。
 */
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import type { DiffHunk } from "../core/diff";
import { scriptJson } from "./panel-message";

export interface DiffFileView {
  path: string;
  hunks: DiffHunk[];
  tooLarge?: boolean;
  truncated?: boolean;
  /** 原文件过大未读入，但 after 已知：仍展示内容并加上提示（T139）。 */
  beforeTruncated?: boolean;
}

export interface DiffPanelHtmlOptions {
  nonce: string;
  cspSource: string;
  locale: Locale;
  toolName: string;
  command: string | null;
  files: DiffFileView[];
  /** 只读快照（审批已结束，回看用；F01）。 */
  readOnly?: boolean;
  /** 当前请求 id：随每条消息回传，宿主用它校验消息归属（T138）。 */
  dialogId: string;
}

/** 把文本转义成 HTML 文本节点。 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[char] ?? char;
  });
}

/** 渲染单行 diff（左侧旧行号、右侧新行号、前缀与内容）。 */
function renderLine(line: DiffHunk["lines"][number]): string {
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
  return `<div class="line ${line.kind}"><span class="ln">${line.oldLine ?? ""}</span><span class="ln">${
    line.newLine ?? ""
  }</span><span class="sign">${sign}</span><span class="text">${escapeHtml(line.text)}</span></div>`;
}

/** 把 hunk 的 del/add 按顺序配对成并排行；context 两侧共享。 */
function pairLines(lines: DiffHunk["lines"]): Array<{ left: DiffHunk["lines"][number] | null; right: DiffHunk["lines"][number] | null }> {
  const rows: Array<{ left: DiffHunk["lines"][number] | null; right: DiffHunk["lines"][number] | null }> = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      index += 1;
      continue;
    }

    const dels: DiffHunk["lines"] = [];
    const adds: DiffHunk["lines"] = [];
    while (index < lines.length && lines[index]?.kind !== "context") {
      const current = lines[index];
      if (!current) break;
      if (current.kind === "del") dels.push(current);
      else if (current.kind === "add") adds.push(current);
      index += 1;
    }
    const count = Math.max(dels.length, adds.length);
    for (let offset = 0; offset < count; offset += 1) {
      rows.push({ left: dels[offset] ?? null, right: adds[offset] ?? null });
    }
  }
  return rows;
}

/** 渲染并排视图的一侧。 */
function renderSplitSide(line: DiffHunk["lines"][number] | null, side: "old" | "new"): string {
  if (!line) return `<div class="side empty"><span class="ln"></span><span class="sign"></span><span class="text"></span></div>`;
  const lineNumber = side === "old" ? line.oldLine : line.newLine;
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
  return `<div class="side ${line.kind}"><span class="ln">${lineNumber ?? ""}</span><span class="sign">${sign}</span><span class="text">${escapeHtml(
    line.text,
  )}</span></div>`;
}

/** 渲染一个文件的并排 hunk。 */
function renderSplitHunks(file: DiffFileView): string {
  return file.hunks
    .map(
      (hunk) =>
        `<div class="hunk"><div class="hunkHeader">@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@</div>${pairLines(
          hunk.lines,
        )
          .map(
            (row) =>
              `<div class="splitRow">${renderSplitSide(row.left, "old")}${renderSplitSide(row.right, "new")}</div>`,
          )
          .join("")}</div>`,
    )
    .join("");
}

/** 渲染一个文件（hunk 头 + 行）。 */
function renderFile(file: DiffFileView, locale: Locale): string {
  const notice = file.beforeTruncated
    ? `<p class="muted">${escapeHtml(t(locale, "approval.beforeTruncated"))}</p>`
    : "";
  if (file.truncated) {
    return `<section class="file" id="file-${encodeURIComponent(file.path)}"><h3>${escapeHtml(file.path)}</h3>
      <p class="muted">${escapeHtml(t(locale, "approval.truncated"))}</p></section>`;
  }
  if (file.tooLarge) {
    return `<section class="file" id="file-${encodeURIComponent(file.path)}"><h3>${escapeHtml(file.path)}</h3>${notice}
      <p class="muted">${escapeHtml(t(locale, "approval.tooLarge"))}</p></section>`;
  }
  if (file.hunks.length === 0) {
    return `<section class="file" id="file-${encodeURIComponent(file.path)}"><h3>${escapeHtml(file.path)}</h3>${notice}
      <p class="muted">${escapeHtml(t(locale, "approval.noChanges"))}</p></section>`;
  }

  const unified = file.hunks
    .map(
      (hunk) =>
        `<div class="hunk"><div class="hunkHeader">@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@</div>${hunk.lines
          .map(renderLine)
          .join("")}</div>`,
    )
    .join("");
  const split = renderSplitHunks(file);

  return `<section class="file" id="file-${encodeURIComponent(file.path)}"><h3>${escapeHtml(file.path)}</h3>${notice}<div class="unifiedView">${unified}</div><div class="splitView">${split}</div></section>`;
}

/** 渲染完整面板页面。 */
export function renderDiffPanelHtml(options: DiffPanelHtmlOptions): string {
  const { nonce, cspSource, locale } = options;
  const files = options.files;
  const readOnly = options.readOnly === true;
  const rail = files
    .map(
      (file) =>
        `<a class="railItem" href="#file-${encodeURIComponent(file.path)}">${escapeHtml(file.path)}</a>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; height: 100vh; display: flex; flex-direction: column; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
  header { flex: 0 0 auto; padding: 8px 12px; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 12px; align-items: baseline; }
  header h1 { margin: 0; font-size: 13px; }
  header .muted { font-size: 11px; }
  main { flex: 1 1 auto; min-height: 0; display: flex; }
  nav { flex: 0 0 200px; overflow-y: auto; border-right: 1px solid var(--vscode-panel-border); padding: 6px; }
  .railItem { display: block; padding: 3px 6px; border-radius: 3px; color: var(--vscode-foreground); text-decoration: none; font-size: 11px; font-family: var(--vscode-editor-font-family); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .railItem:hover { background: var(--vscode-list-hoverBackground); }
  .content { flex: 1 1 auto; overflow: auto; padding: 8px 12px; }
  .file { margin-bottom: 18px; }
  .file h3 { margin: 0 0 6px; font-size: 12px; font-family: var(--vscode-editor-font-family); }
  .hunk { border: 1px solid var(--vscode-panel-border); border-radius: 4px; overflow: hidden; margin-bottom: 8px; }
  .hunkHeader { padding: 2px 8px; font-size: 10.5px; color: var(--vscode-descriptionForeground); background: var(--vscode-textCodeBlock-background); font-family: var(--vscode-editor-font-family); }
  .line { display: flex; gap: 6px; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, 12px); line-height: 1.45; white-space: pre; }
  .line .ln { flex: 0 0 36px; text-align: right; color: var(--vscode-descriptionForeground); user-select: none; }
  .line .sign { flex: 0 0 10px; user-select: none; }
  .line .text { flex: 1 1 auto; }
  .splitView { display: none; }
  .content.split .unifiedView { display: none; }
  .content.split .splitView { display: block; }
  .splitRow { display: grid; grid-template-columns: 1fr 1fr; }
  .side { display: flex; gap: 6px; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, 12px); line-height: 1.45; white-space: pre; overflow: hidden; }
  .side .ln { flex: 0 0 36px; text-align: right; color: var(--vscode-descriptionForeground); user-select: none; }
  .side .sign { flex: 0 0 10px; user-select: none; }
  .side .text { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; }
  .side.add { background: var(--vscode-diffEditor-insertedLineBackground, rgba(70, 149, 74, 0.15)); }
  .side.del { background: var(--vscode-diffEditor-removedLineBackground, rgba(229, 83, 75, 0.15)); }
  .side.add .sign { color: var(--vscode-charts-green); }
  .side.del .sign { color: var(--vscode-charts-red); }
  .side.empty { background: var(--vscode-editor-background); }
  .line.add { background: var(--vscode-diffEditor-insertedLineBackground, rgba(70, 149, 74, 0.15)); }
  .line.del { background: var(--vscode-diffEditor-removedLineBackground, rgba(229, 83, 75, 0.15)); }
  .line.add .sign { color: var(--vscode-charts-green); }
  .line.del .sign { color: var(--vscode-charts-red); }
  .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
  pre.command { margin: 0 0 12px; padding: 6px 8px; background: var(--vscode-textCodeBlock-background); border-radius: 4px; font-family: var(--vscode-editor-font-family); font-size: 12px; white-space: pre-wrap; }
  footer { flex: 0 0 auto; border-top: 1px solid var(--vscode-panel-border); padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  textarea { width: 100%; min-height: 44px; resize: vertical; box-sizing: border-box; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--vscode-input-border, transparent); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-family: inherit; font-size: 12px; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); }
  button { padding: 4px 12px; border: none; border-radius: 2px; cursor: pointer; font-size: 12px; user-select: none; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(t(locale, "approval.title"))} · ${escapeHtml(options.toolName)}</h1>
  <span class="muted">${escapeHtml(t(locale, "approval.files", { count: files.length }))}</span>
  <button id="view-toggle" type="button" aria-label="${escapeHtml(t(locale, "diff.viewToggle"))}" aria-pressed="false" data-split="${escapeHtml(
    t(locale, "diff.split"),
  )}" data-unified="${escapeHtml(t(locale, "diff.unified"))}">${escapeHtml(t(locale, "diff.split"))}</button>
</header>
<main>
  <nav>${rail}</nav>
  <div class="content">
    ${options.command !== null ? `<pre class="command">${escapeHtml(options.command)}</pre>` : ""}
    ${files.map((file) => renderFile(file, locale)).join("")}
  </div>
</main>
<footer>
  ${
    readOnly
      ? `<div class="muted">${escapeHtml(t(locale, "diff.readOnly"))}</div>`
      : `<textarea id="comment" placeholder="${escapeHtml(t(locale, "approval.commentPlaceholder"))}"></textarea>`
  }
  <div class="actions">
    ${
      readOnly
        ? `<button id="close">${escapeHtml(t(locale, "diff.close"))}</button>`
        : `<button id="cancel">${escapeHtml(t(locale, "dialog.select.cancel"))}</button>
    <button id="reject">${escapeHtml(t(locale, "approval.reject"))}</button>
    <button id="apply-all">${escapeHtml(t(locale, "approval.applyAll"))}</button>
    <button id="apply" class="primary">${escapeHtml(t(locale, "approval.apply"))}</button>`
    }
  </div>
</footer>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const dialogId = ${scriptJson(options.dialogId)};
  const readOnly = ${readOnly ? "true" : "false"};
  const comment = document.getElementById("comment");
  const send = (decision) => vscode.postMessage({ type: "decision", dialogId, decision, comment: comment ? comment.value.trim() : "" });
  document.getElementById("close")?.addEventListener("click", () => vscode.postMessage({ type: "close", dialogId }));
  if (!readOnly) {
    document.getElementById("apply").addEventListener("click", () => send("apply"));
    document.getElementById("apply-all").addEventListener("click", () => send("apply-all"));
    document.getElementById("reject").addEventListener("click", () => send("reject"));
    document.getElementById("cancel").addEventListener("click", () => send("cancel"));
  }
  window.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") { event.preventDefault(); vscode.postMessage({ type: "close", dialogId }); }
    if (!readOnly && event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send("apply"); }
  });
</script>
</body>
</html>`;
}
