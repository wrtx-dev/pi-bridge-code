/**
 * 子代理执行过程：文字按 Markdown 渲染，工具调用复用普通工具卡片。
 *
 * 交互：运行中默认展开（能边跑边看），结束后默认折叠；两种状态都能一键
 * 「查看过程 / 隐藏过程」，不用等任务结束。
 */
import { memo, useEffect, useState, type ReactNode } from "react";
import type { AgentTraceStep } from "../../shared/protocol";
import { useT } from "../i18n";
import { Markdown } from "../messages/Markdown";
import styles from "../styles/app.module.css";
import { ToolCard } from "./ToolCard";
import type { ToolNode } from "./registry";

/** 过程里的工具步骤 → 普通工具卡片节点（复用同一套摘要与输出折叠）。 */
function toToolNode(step: Extract<AgentTraceStep, { kind: "tool" }>): ToolNode {
  return {
    kind: "tool",
    id: step.id,
    toolCallId: step.id,
    toolName: step.tool,
    args: step.args,
    status: step.status,
    output: step.output,
    isError: step.status === "error",
    durationMs: step.durationMs,
    ts: 0,
  };
}

export const AgentTrace = memo(function AgentTrace({
  trace,
  live,
}: {
  trace: readonly AgentTraceStep[];
  live: boolean;
}): ReactNode {
  const t = useT();
  const [visible, setVisible] = useState(live);
  // 运行中展开、结束后折叠；用户手动切换仍然生效（下一次状态变化前）。
  useEffect(() => {
    if (!live) setVisible(false);
  }, [live]);
  if (trace.length === 0) return null;

  return (
    <div className={styles.agentTraceBox}>
      <button
        type="button"
        className={styles.agentTraceToggle}
        aria-expanded={visible}
        onClick={() => setVisible((value) => !value)}
      >
        {visible ? t("agent.hideTrace") : t("agent.trace", { count: trace.length })}
      </button>
      {visible ? (
        <ol className={styles.agentTraceList}>
          {trace.map((step, index) =>
            step.kind === "text" ? (
              <li key={`text-${index}-${step.text.slice(0, 12)}`} className={styles.agentTraceText}>
                <Markdown text={step.text} />
              </li>
            ) : (
              <li key={`${step.id}-${index}`} className={styles.agentTraceStep}>
                <ToolCard node={toToolNode(step)} />
              </li>
            ),
          )}
        </ol>
      ) : null}
    </div>
  );
});
