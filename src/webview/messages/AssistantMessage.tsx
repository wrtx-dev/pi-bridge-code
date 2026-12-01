/**
 * 助手消息：按 block 顺序渲染文本、思考、工具调用占位。
 *
 * 流式期间 `streaming=true`，但内容以宿主补丁为准（vm 里 text_end 已覆盖为权威内容）。
 */
import { useMemo, type ReactNode } from "react";
import { formatCost, formatTokens } from "../../shared/format";
import type { MessageNode } from "../../shared/protocol";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { Markdown } from "./Markdown";
import { ThinkingBlock } from "./ThinkingBlock";

export function AssistantMessage({ node }: { node: Extract<MessageNode, { kind: "assistant" }> }): ReactNode {
  const t = useT();
  const showThinking = useAppStore((store) => store.state.settings.showThinking);
  const messages = useAppStore((store) => store.messages);
  // 工具卡是工具调用的权威呈现；已有卡片时不再把 assistant 的 toolCall 块渲染成一行提示（R2-5）。
  const toolCallIds = useMemo(
    () => new Set(messages.filter((item) => item.kind === "tool").map((item) => item.toolCallId)),
    [messages],
  );

  return (
    <div className={styles.assistant}>
      {node.blocks.map((block, index) => {
        if (block.kind === "text") {
          return <Markdown key={`text-${index}`} text={block.text} />;
        }
        if (block.kind === "thinking") {
          if (!showThinking) return null;
          return <ThinkingBlock key={`thinking-${index}`} text={block.text} done={block.done} redacted={block.redacted} />;
        }
        if (block.toolCallId && toolCallIds.has(block.toolCallId)) return null;
        return (
          <div key={`toolcall-${block.toolCallId || index}`} className={styles.systemNotice}>
            {block.name}
            {block.done ? "" : " …"}
          </div>
        );
      })}

      {node.streaming ? null : (
        <div className={styles.assistantMeta}>
          {node.stopReason === "aborted" ? `${t("message.aborted")} · ` : null}
          {node.stopReason === "error" && node.errorMessage ? node.errorMessage : null}
          {node.usage
            ? t("message.usage", {
                total: formatTokens(node.usage.total),
                cost: formatCost(node.usage.cost),
              })
            : null}
        </div>
      )}
    </div>
  );
}
