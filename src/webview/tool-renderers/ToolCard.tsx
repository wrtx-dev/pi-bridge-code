/**
 * 工具卡片：回答三个问题——做了什么、改哪、成不成（`docs/ui-and-state.md §4.4`）。
 *
 * 刻意保持三段：头部（工具名 + 摘要 + 审批 + 状态）、按工具分档的输出区、折叠/截断脚注。
 * **不展示原始参数**：`edit`/`write` 的 args 含整段文件内容，展开就是几百行 JSON；
 * 摘要已经表达目标，细节在 diff 面板或 OutputChannel 里看。
 */
import { useState, type ReactNode } from "react";
import { formatDuration } from "../../shared/format";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";
import { getToolRenderer, isImagePath, type PreviewLine, type ToolNode } from "../tool-renderers/registry";
import { Thumbnail } from "./Thumbnail";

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
  const outputLines = node.output ? node.output.replace(/\n+$/, "").split("\n") : [];

  // 所有卡片默认折叠：成功工具不主动铺输出；失败时仍先露出前几行错误。
  const wantsOutput = renderer?.output ?? true;
  const hasOutput = (node.output ?? "").trim().length > 0;
  const liveOutput = node.status === "running" && hasOutput && wantsOutput;
  const showOutput = node.status === "error" || liveOutput || (wantsOutput && expanded);
  const visibleOutput = expanded
    ? (node.output ?? "").replace(/\n+$/, "")
    : node.status === "error" || liveOutput
      ? outputLines.slice(0, maxLines).join("\n")
      : "";
  const hiddenLines = Math.max(0, outputLines.length - maxLines);
  const canCollapse =
    hasOutput &&
    (node.status === "error" || liveOutput ? hiddenLines > 0 : wantsOutput);

  // 缩略内容（T28）：read 前几行、edit/write 的改动片段；图片只显示缩略图。
  const image = isImagePath(String(node.args.path ?? node.args.file_path ?? node.args.file ?? ""));
  const previewLines: PreviewLine[] = image ? [] : (renderer?.preview?.(node) ?? []);
  // 输出区已经在显示同样内容时，缩略就是重复。
  const hasVisibleOutput = showOutput && hasOutput;
  const hiddenPreview =
    node.toolName === "read" ? Math.max(0, (node.output ?? "").split("\n").filter((line) => line.trim().length > 0).length - previewLines.length) : 0;
  const failed = node.status === "error" || node.isError === true;
  // 只有写类工具在结束之后才有"回看 diff"的意义：运行中还没有提案。
  const canReview =
    (node.toolName === "edit" || node.toolName === "write") &&
    (node.status === "ok" || node.status === "error");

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
                : node.approval === "approved"
                  ? "tool.approval.approved"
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

      <Thumbnail node={node} />

      {!hasVisibleOutput && previewLines.length > 0 ? (
        <div className={styles.toolPreview}>
          {previewLines.map((line, index) => (
            <div
              key={`${line.kind}-${index}`}
              className={cx(
                styles.toolPreviewLine,
                line.kind === "add" ? styles.add : "",
                line.kind === "del" ? styles.del : "",
              )}
            >
              <span className={styles.toolPreviewSign}>{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
              <span className={styles.toolPreviewText}>{line.text}</span>
            </div>
          ))}
          {hiddenPreview > 0 ? (
            <div className={styles.toolDetails}>{t("tool.previewMore", { count: hiddenPreview })}</div>
          ) : null}
        </div>
      ) : null}

      {showOutput && hasOutput ? (
        <pre className={cx(styles.toolOutput, failed ? styles.toolOutputError : "")}>{visibleOutput}</pre>
      ) : null}

      {/* 运行中不喊"无输出"：那时本来就没有，等结束再判断。 */}
      {!hasOutput && node.status === "ok" && wantsOutput ? (
        <div className={styles.toolDetails}>{t("tool.empty")}</div>
      ) : null}

      {canCollapse ? (
        <button
          type="button"
          className={styles.toolExpand}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? t("tool.collapse")
            : t("tool.expand", {
                count: node.status === "error" || liveOutput ? hiddenLines : outputLines.length,
              })}
        </button>
      ) : null}

      {node.outputTruncated ? <div className={styles.toolDetails}>{t("tool.truncated")}</div> : null}

      {/* 审批结束后回看改动（F01）：按 toolCallId 读 spool，用只读面板打开。 */}
      {canReview ? (
        <button
          type="button"
          className={styles.toolExpand}
          onClick={() => postToHost({ kind: "tool/open-diff", toolCallId: node.toolCallId })}
        >
          {t("tool.reviewDiff")}
        </button>
      ) : null}

      {renderer?.extra ? renderer.extra(node, t) : null}
    </div>
  );
}
