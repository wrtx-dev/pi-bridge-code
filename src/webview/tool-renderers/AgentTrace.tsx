/**
 * 子代理执行过程：文字按 Markdown 渲染，工具调用复用普通工具卡片。
 *
 * 交互：默认折叠，是否展开完全由用户点击决定；运行中也不主动展开。
 */
import { memo, useState, type ReactNode } from "react";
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
}: {
  trace: readonly AgentTraceStep[];
}): ReactNode {
  const t = useT();
  const [visible, setVisible] = useState(false);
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
