/**
 * 工具卡片：回答三个问题——做了什么、改哪、成不成（ui-and-state.md §4.4）。
 *
 * M1 是只读卡片：显示参数摘要、状态、耗时、折叠输出与原始参数。
 * 写入审批与 diff 在 M3 接入，卡片结构不变（registry 的 extra 槽位）。
 */
import { useState, type ReactNode } from "react";
import { formatDuration } from "../../shared/format";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";
import { getToolRenderer, type ToolNode } from "../tool-renderers/registry";

/** 兜底摘要：压缩成一行 JSON，保证任何未知工具都还有信息可用。 */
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
  const hiddenLines = Math.max(0, outputLines.length - maxLines);
  const visibleOutput = expanded ? (node.output ?? "") : outputLines.slice(0, maxLines).join("\n");
  const statusLabel = t(`tool.${node.status}` as const);
  const hasOutput = outputLines.length > 0 && node.output !== undefined && node.output.length > 0;

  return (
    <div className={styles.toolCard}>
      <div className={styles.toolHeader}>
        <span className={styles.toolName}>{node.toolName}</span>
        <span className={styles.toolSummary} title={summary}>
          {summary}
        </span>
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
        <span className={`${styles.toolStatus} ${node.status === "error" ? styles.error : ""}`}>
          {statusLabel}
          {node.durationMs !== undefined ? ` · ${formatDuration(node.durationMs)}` : ""}
        </span>
      </div>

      {hasOutput ? (
        <pre className={styles.toolOutput}>{visibleOutput}</pre>
      ) : (
        <div className={styles.toolDetails}>{t("tool.empty")}</div>
      )}

      {hasOutput && (hiddenLines > 0 || expanded) ? (
        <button type="button" className={styles.bannerLink} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "−" : `+${hiddenLines}`}
        </button>
      ) : null}

      {node.outputTruncated ? <div className={styles.toolDetails}>{t("tool.truncated")}</div> : null}

      <details className={styles.toolDetails}>
        <summary>{t("tool.raw")}</summary>
        <pre className={styles.toolRaw}>{JSON.stringify(node.args, null, 2)}</pre>
      </details>

      {renderer?.extra ? renderer.extra(node, t) : null}
    </div>
  );
}
