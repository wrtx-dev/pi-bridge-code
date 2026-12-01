/**
 * 工具卡片：回答三个问题——做了什么、改哪、成不成（`docs/ui-and-state.md §4.4`）。
 *
 * 刻意保持三段：头部（工具名 + 摘要 + 审批 + 状态）、按工具分档的输出区、折叠/截断脚注。
 * **不展示原始参数**：`edit`/`write` 的 args 含整段文件内容，展开就是几百行 JSON；
 * 摘要已经表达目标，细节在 diff 面板或 OutputChannel 里看。
 */
import { useState, type ReactNode } from "react";
import { formatDuration } from "../../shared/format";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";
import { getToolRenderer, type ToolNode } from "../tool-renderers/registry";

/** 兜底摘要：压缩成一行，保证任何未知工具都还有信息可用。 */
function fallbackSummary(node: ToolNode): string {
  const json = JSON.stringify(node.args);
  return json === "{}" ? "" : json.length > 120 ? `${json.slice(0, 120)}…` : json;
}

export function ToolCard({ node }: { node: ToolNode }): ReactNode {
  const t = useT();
  const maxLines = useAppStore((store) => store.state.settings.maxToolOutputLines);
  const [expanded, setExpanded] = useState(false);

  const renderer = getToolRenderer(node.toolName);
  const summary = renderer?.summary(node) || fallbackSummary(node);
  const outputLines = node.output ? node.output.split("\n") : [];

  // 输出分档：注册表默认铺输出；`read`/`write`/`edit` 关掉，失败时仍要看到错误文本。
  const wantsOutput = renderer?.output ?? true;
  const showOutput = node.status === "error" || wantsOutput;
  const hasOutput = outputLines.length > 0 && node.output !== undefined && node.output.length > 0;
  const visibleOutput = expanded ? (node.output ?? "") : outputLines.slice(0, maxLines).join("\n");
  const hiddenLines = Math.max(0, outputLines.length - maxLines);
  const canCollapse = hasOutput && hiddenLines > 0;
  const failed = node.status === "error" || node.isError === true;

  return (
    <div className={styles.toolCard}>
      <div className={styles.toolHeader}>
        <span className={styles.toolName}>{node.toolName}</span>
        {summary ? (
          <span className={styles.toolSummary} title={summary}>
            {summary}
          </span>
        ) : (
          <span className={styles.toolSummarySpacer} />
        )}
        {node.approval ? (
          <span className={cx(styles.chip, node.approval === "rejected" ? styles.warn : "")}>
            {t(
              node.approval === "applied"
                ? "tool.approval.applied"
                : node.approval === "rejected"
                  ? "tool.approval.rejected"
                  : "tool.approval.auto",
            )}
          </span>
        ) : null}
        <span className={cx(styles.toolStatus, failed ? styles.error : "")}>
          {t(`tool.${node.status}` as const)}
          {node.durationMs !== undefined ? ` · ${formatDuration(node.durationMs)}` : ""}
        </span>
      </div>

      {showOutput && hasOutput ? (
        <pre className={cx(styles.toolOutput, failed ? styles.toolOutputError : "")}>{visibleOutput}</pre>
      ) : null}

      {/* 运行中不喊"无输出"：那时本来就没有，等结束再判断。 */}
      {showOutput && !hasOutput && (node.status === "ok" || node.status === "error") ? (
        <div className={styles.toolDetails}>{t("tool.empty")}</div>
      ) : null}

      {canCollapse ? (
        <button
          type="button"
          className={styles.toolExpand}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t("tool.collapse") : t("tool.expand", { count: hiddenLines })}
        </button>
      ) : null}

      {node.outputTruncated ? <div className={styles.toolDetails}>{t("tool.truncated")}</div> : null}

      {renderer?.extra ? renderer.extra(node, t) : null}
    </div>
  );
}
