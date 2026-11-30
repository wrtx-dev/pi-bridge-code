/**
 * 设置面板 HTML（纯函数）。
 *
 * 每个可写项一个「保存」按钮，提交 { type:"set", key, value, kind }；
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

  const attrs = `data-key="${escapeHtml(field.key)}" data-kind="${field.kind}"`;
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
          .map(
            (field) => `<div class="row">
              <span class="label" title="${escapeHtml(field.key)}">${escapeHtml(field.key)}</span>
              <div class="control">${renderControl(field, locale)}</div>
              ${field.layer === "C" || field.layer === "L2"
                ? `<button class="save" data-save="${escapeHtml(field.key)}">${escapeHtml(t(locale, "settings.save"))}</button>`
                : `<span class="layer">${field.layer}</span>`}
            </div>`,
          )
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
  .control input[type=text], .control input[type=number], .control select, .control textarea { flex: 1 1 auto; min-width: 0; padding: 3px 6px; border-radius: 3px; border: 1px solid var(--vscode-input-border, transparent); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-size: 12px; font-family: var(--vscode-editor-font-family); }
  .control textarea { resize: vertical; }
  button { padding: 3px 10px; border: none; border-radius: 2px; cursor: pointer; font-size: 11px; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .layer { flex: 0 0 auto; font-size: 10px; color: var(--vscode-descriptionForeground); }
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
  document.querySelectorAll("button[data-save]").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.save;
      const control = document.querySelector('[data-key="' + key + '"]');
      if (!control) return;
      vscode.postMessage({ type: "set", key, kind: control.dataset.kind, value: readValue(control, control.dataset.kind) });
    });
  });
  document.querySelectorAll("button[data-action]").forEach((button) => {
    button.addEventListener("click", () => vscode.postMessage({ type: button.dataset.action }));
  });
</script>
</body>
</html>`;
}
