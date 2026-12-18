/**
 * webview 入口：挂载 React 根并引入基础样式。
 * 不在这里做任何数据请求——首帧只是骨架，宿主随后推快照。
 */
import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { t } from "../shared/i18n";
import "./styles/base.css";

/** 渲染异常降级（T181）：白屏比错误页更难排查。 */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: string | null } {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override render(): ReactNode {
    if (this.state.error !== null) {
      // 宿主在 HTML 上注入当前 locale 的 lang；错误页文案与 lang 保持一致（T244）。
      const locale = document.documentElement.lang.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
      return (
        <div style={{ padding: 16, fontFamily: "var(--vscode-font-family)" }}>
          <h3>{t(locale, "error.title")}</h3>
          <pre style={{ whiteSpace: "pre-wrap" }}>{this.state.error}</pre>
          <button type="button" onClick={() => this.setState({ error: null })}>
            {t(locale, "error.retry")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const container = document.getElementById("root");
if (!container) throw new Error("webview 缺少 #root 容器");

createRoot(container).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
