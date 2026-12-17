/**
 * 系统提示词面板的 HTML（纯函数，便于单测，D31）。
 *
 * 只读展示：左栏分段导航、右栏完整正文；动作（复制全文 / 复制 JSON / 刷新）
 * 统一以 `{ type: "action", action }` 发给宿主，由宿主用剪贴板与重读处理。
 */
import { t, type MessageKey } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { escapeHtml } from "./diff-panel-html";
import type { SystemPromptPanelData } from "../core/system-prompt";

/** 面板里的一段（`displaySections` 的结果，可能已折叠）。 */
export type SystemPromptPanelSection = SystemPromptPanelData["sections"][number];

/** 面板需要的全部数据（宿主算好后整页渲染）。 */
export type { SystemPromptPanelData };

export interface SystemPromptPanelHtmlOptions {
  nonce: string;
  cspSource: string;
  locale: Locale;
  data: SystemPromptPanelData;
}

/** 已知分段的展示名 key（未知段原样显示 slug）。 */
const SECTION_LABEL_KEYS: Record<string, MessageKey> = {
  preamble: "systemPrompt.section.preamble",
  tools: "systemPrompt.section.tools",
  rules: "systemPrompt.section.rules",
  docs: "systemPrompt.section.docs",
  project_context: "systemPrompt.section.project_context",
  skills: "systemPrompt.section.skills",
  cwd: "systemPrompt.section.cwd",
  addendum: "systemPrompt.section.addendum",
  content: "systemPrompt.section.content",
  prompt: "systemPrompt.section.prompt",
};

/** 分段标题的展示名（未知段/原型链名字原样显示，T159）。 */
function sectionLabel(locale: Locale, name: string): string {
  // 不能用 `SECTION_LABEL_KEYS[name]`直接查：section 名来自提示词，可为 constructor/toString/__proto__
  const key = Object.prototype.hasOwnProperty.call(SECTION_LABEL_KEYS, name)
    ? SECTION_LABEL_KEYS[name]
    : undefined;
  return typeof key === "string" ? t(locale, key) : name;
}

/** 不可用原因 → 可操作文案。 */
function unavailableText(locale: Locale, data: SystemPromptPanelData): string {
  const reason = data.read.unavailable ?? "no-system-message";
  const key: MessageKey =
    reason === "no-session"
      ? "systemPrompt.noSession"
      : reason === "no-messages"
        ? "systemPrompt.noMessages"
        : reason === "read-failed"
          ? "systemPrompt.readFailed"
          : "systemPrompt.noMessage";
  const base = t(locale, key);
  return data.read.detail ? `${base}\n\n${data.read.detail}` : base;
}

/** 渲染系统提示词面板。 */
export function renderSystemPromptPanelHtml(options: SystemPromptPanelHtmlOptions): string {
  const { nonce, cspSource, locale, data } = options;
  const hasPrompt = data.read.record !== null;
  const record = data.read.record;

  const meta = [
    data.sessionName || t(locale, "systemPrompt.unnamed"),
    data.modelName,
    t(locale, "systemPrompt.messageCount", { count: data.messageCount }),
    ...(record && record.systemMessageCount > 1
      ? [t(locale, "systemPrompt.replayed", { count: record.systemMessageCount })]
      : []),
    t(locale, "systemPrompt.source"),
  ]
    .filter((item) => item.length > 0)
    .map((item) => `<span class="metaItem">${escapeHtml(item)}</span>`)
    .join("");

  const nav = hasPrompt
    ? `<nav>${data.sections
        .map((section, index) => `<a href="#s${index}" class="navItem">${escapeHtml(sectionLabel(locale, section.name))}</a>`)
        .join("")}</nav>`
    : "";

  const body = hasPrompt
    ? `<div class="prompt">${data.sections
        .map(
          (section, index) => `<section id="s${index}">
            <h2>${escapeHtml(sectionLabel(locale, section.name))}<span class="slug">${escapeHtml(section.name)}</span></h2>
            <pre>${escapeHtml(section.text)}</pre>
            ${
              section.truncated
                ? `<p class="hint">${escapeHtml(
                    t(locale, "systemPrompt.sectionFolded", { count: section.totalChars }),
                  )}</p>`
                : ""
            }
          </section>`,
        )
        .join("")}</div>`
    : `<div class="empty"><p>${escapeHtml(unavailableText(locale, data))}</p>
        <button data-action="refresh">${escapeHtml(t(locale, "systemPrompt.refresh"))}</button></div>`;

  const folded = data.displayTruncated
    ? `<p class="hint warn">${escapeHtml(t(locale, "systemPrompt.foldedNote"))}</p>`
    : "";
  const tools =
    record && record.tools.length > 0
      ? `<p class="hint">${escapeHtml(t(locale, "systemPrompt.tools", { tools: record.tools.join(", ") }))}</p>`
      : "";

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; padding: 0; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; padding: 10px 14px 8px; background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border, transparent); }
  h1 { margin: 0; font-size: 14px; flex: 1 1 auto; }
  header button { padding: 3px 10px; border: none; border-radius: 2px; cursor: pointer; font-size: 11px; user-select: none; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  header button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 12px; padding: 6px 14px 10px; font-size: 11px; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-panel-border, transparent); }
  .layout { display: flex; align-items: flex-start; gap: 0; }
  nav { position: sticky; top: 78px; flex: 0 0 170px; display: flex; flex-direction: column; gap: 2px; padding: 10px 8px; max-height: calc(100vh - 78px); overflow: auto; border-right: 1px solid var(--vscode-panel-border, transparent); }
  .navItem { padding: 3px 8px; border-radius: 3px; color: var(--vscode-foreground); text-decoration: none; font-size: 11px; }
  .navItem:hover { background: var(--vscode-list-hoverBackground); }
  .prompt { flex: 1 1 auto; min-width: 0; padding: 4px 16px 32px; }
  section { margin-top: 18px; }
  h2 { display: flex; align-items: baseline; gap: 8px; margin: 0 0 6px; font-size: 12px; color: var(--vscode-descriptionForeground); font-weight: 600; }
  .slug { font-family: var(--vscode-editor-font-family); font-size: 10px; opacity: 0.7; font-weight: 400; }
  pre { margin: 0; padding: 10px 12px; border-radius: 4px; background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.1)); border: 1px solid var(--vscode-panel-border, transparent); font-family: var(--vscode-editor-font-family); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; user-select: text; }
  .empty { padding: 32px 16px; max-width: 620px; }
  .empty p { white-space: pre-wrap; font-size: 12px; color: var(--vscode-descriptionForeground); }
  .empty button { margin-top: 8px; padding: 3px 10px; border: none; border-radius: 2px; cursor: pointer; font-size: 11px; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .hint { margin: 8px 16px; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .hint.warn { color: var(--vscode-editorWarning-foreground, var(--vscode-descriptionForeground)); }
  section .hint { margin: 4px 0 0; }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(t(locale, "systemPrompt.title"))}</h1>
  ${
    hasPrompt
      ? `<button class="primary" data-action="copy">${escapeHtml(t(locale, "systemPrompt.copy"))}</button>
  <button data-action="copy-json">${escapeHtml(t(locale, "systemPrompt.copyJson"))}</button>
  <button data-action="refresh">${escapeHtml(t(locale, "systemPrompt.refresh"))}</button>`
      : ""
  }
</header>
<div class="meta">${meta}</div>
${folded}${tools}
<div class="layout">${nav}${body}</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  for (const button of document.querySelectorAll("button[data-action]")) {
    button.addEventListener("click", () => {
      vscode.postMessage({ type: "action", action: button.dataset.action });
    });
  }
</script>
</body>
</html>`;
}
