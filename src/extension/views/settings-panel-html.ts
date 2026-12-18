/**
 * 设置面板 HTML（纯函数）。
 *
 * 可写项修改即提交 { type:"set", key, value, kind }，没有逐项保存按钮；
 * L1/L3 只展示提示与跳转，不通过面板写配置。
 */
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { escapeHtml } from "./diff-panel-html";
import type { SettingsGroup, SettingField } from "./settings-schema";

export interface SettingsPanelHtmlOptions {
  nonce: string;
  cspSource: string;
  locale: Locale;
  groups: readonly SettingsGroup[];
}

/** 数组值渲染成每行一项，提交时宿主按行拆分。 */
function arrayValue(value: string | number | boolean | string[]): string {
  return Array.isArray(value) ? value.join("\n") : "";
}

/** 渲染一个控件的 input/select/textarea；只读项显示纯文本。 */
function renderControl(field: SettingField, locale: Locale): string {
  if (field.readOnly) {
    const text = field.hint ?? String(field.value);
    const button =
      field.key === "piSettings"
        ? `<button data-action="open-pi-settings">${escapeHtml(t(locale, "settings.openPi"))}</button>`
        : "";
    return `<span class="value muted">${escapeHtml(text)}</span>${button}`;
  }

  const attrs = `data-key="${escapeHtml(field.key)}" data-kind="${field.kind}" data-layer="${field.layer}"`;
  switch (field.kind) {
    case "boolean":
      return `<input type="checkbox" ${attrs} ${field.value === true ? "checked" : ""} />`;
    case "number":
      return `<input type="number" ${attrs} value="${escapeHtml(String(field.value))}" />`;
    case "enum": {
      const options = (field.options ?? [])
        .map(
          (option) =>
            `<option value="${escapeHtml(option.value)}" ${option.value === field.value ? "selected" : ""}>${escapeHtml(option.label)}</option>`,
        )
        .join("");
      return `<select ${attrs}>${options}</select>`;
    }
    case "stringArray":
      return `<textarea ${attrs} rows="3">${escapeHtml(arrayValue(field.value))}</textarea>`;
    default:
      return `<input type="text" ${attrs} value="${escapeHtml(String(field.value))}" />`;
  }
}

/** 渲染完整设置面板。 */
export function renderSettingsPanelHtml(options: SettingsPanelHtmlOptions): string {
  const { nonce, cspSource, locale, groups } = options;

  const groupsHtml = groups
    .map(
      (group) => `<section class="group">
        <h2>${escapeHtml(group.title)}</h2>
        ${group.fields
          .map((field) => {
            const hint =
              !field.readOnly && field.hint
                ? `<p class="fieldHint">${escapeHtml(field.hint)}</p>`
                : "";
            return `<div class="row">
              <span class="label" title="${escapeHtml(field.key)}">${escapeHtml(field.key)}</span>
              <div class="control-wrap">${hint}<div class="control">${renderControl(field, locale)}</div></div>
            </div>`;
          })
          .join("")}
      </section>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; padding: 14px 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  h1 { margin: 0; font-size: 15px; }
  h2 { margin: 18px 0 6px; font-size: 12px; color: var(--vscode-descriptionForeground); font-weight: 600; }
  .row { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
  .label { flex: 0 0 170px; font-size: 11px; font-family: var(--vscode-editor-font-family); overflow: hidden; text-overflow: ellipsis; }
  .control { flex: 1 1 auto; min-width: 0; display: flex; gap: 6px; align-items: center; }
  .control-wrap { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .fieldHint { margin: 0; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .control input[type=text], .control input[type=number], .control select, .control textarea { flex: 1 1 auto; min-width: 0; padding: 3px 6px; border-radius: 3px; border: 1px solid var(--vscode-input-border, transparent); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-size: 12px; font-family: var(--vscode-editor-font-family); }
  .control textarea { resize: vertical; }
  button { padding: 3px 10px; border: none; border-radius: 2px; cursor: pointer; font-size: 11px; user-select: none; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
  .value { flex: 1 1 auto; min-width: 0; }
  .hint { margin-top: 12px; font-size: 11px; color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(t(locale, "settings.title"))}</h1>
  <button data-action="open-vscode-settings">${escapeHtml(t(locale, "settings.openVscode"))}</button>
</header>
${groupsHtml}
<p class="hint">${escapeHtml(t(locale, "settings.note"))}</p>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const readValue = (control, kind) => {
    if (kind === "boolean") return control.checked;
    if (kind === "number") return Number(control.value);
    if (kind === "stringArray") return control.value.split("\\n").map((line) => line.trim()).filter(Boolean);
    return control.value;
  };
  // 修改即生效：change（失焦/选项变化）提交；文本输入额外做 500ms 防抖。
  document.querySelectorAll("[data-key]").forEach((control) => {
    const commit = () => {
      const kind = control.dataset.kind;
      // 空数字输入不能按 Number("")=0 提交（会写进低于 minimum 的值）。
      if (kind === "number" && control.value.trim() === "") return;
      const value = readValue(control, kind);
      if (kind === "number" && !Number.isFinite(value)) return;
      vscode.postMessage({ type: "set", key: control.dataset.key, kind, value });
    };
    control.addEventListener("change", commit);
    // L2 文本每次输入都写半截值会破坏下次启动；只在 change（失焦）提交。
    if (control.dataset.layer !== "L2" && (control.tagName === "TEXTAREA" || control.type === "text")) {
      let timer;
      control.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(commit, 500);
      });
    }
  });
  document.querySelectorAll("button[data-action]").forEach((button) => {
    button.addEventListener("click", () => vscode.postMessage({ type: button.dataset.action }));
  });
  // 外部（输入框上方快捷条）改了配置：只同步控件值，不整页重渲染，避免丢焦点/丢草稿。
  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || message.type !== "sync" || typeof message.values !== "object") return;
    document.querySelectorAll("[data-key]").forEach((control) => {
      const key = control.dataset.key;
      if (!(key in message.values)) return;
      const value = message.values[key];
      const next = control.type === "checkbox" ? value === true : Array.isArray(value) ? value.join("\\n") : String(value ?? "");
      // 聚焦中的控件只在值确实被拒绝/纠正时回写，避免覆盖正在输入的内容。
      if (document.activeElement === control) {
        const current = control.type === "checkbox" ? control.checked : control.value;
        if (current === next) return;
      }
      if (control.type === "checkbox") control.checked = next === true;
      else control.value = String(next);
    });
  });
</script>
</body>
</html>`;
}
