/**
 * 消息流：唯一的滚动容器（决策 D2）。
 *
 * - 只在用户停留在底部时自动跟随；否则显示"有新消息"按钮，避免抢滚动位置
 * - 系统通知（`notify`）也在这里留痕，保证不只靠会消失的 toast
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";
import { AssistantMessage } from "../messages/AssistantMessage";
import { DividerBlock } from "../messages/DividerBlock";
import { ErrorBlock } from "../messages/ErrorBlock";
import { UserMessage } from "../messages/UserMessage";
import { EmptyState } from "./EmptyState";
import { ToolCard } from "../tool-renderers/ToolCard";

/** 距底部多少像素内视为"跟随中"。 */
const BOTTOM_THRESHOLD_PX = 48;

/** 单条消息节点的分派；新增类型必须在这里有分支，否则渲染成占位。 */
function renderMessage(node: MessageNode, toolCallIds: ReadonlySet<string>): ReactNode {
  switch (node.kind) {
    case "user":
      return <UserMessage node={node} />;
    case "assistant":
      return <AssistantMessage node={node} toolCallIds={toolCallIds} />;
    case "tool":
      return <ToolCard node={node} />;
    case "divider":
      return <DividerBlock node={node} />;
    case "error":
      return <ErrorBlock node={node} />;
    default:
      return null;
  }
}

/**
 * 单行消息：memo 依赖 node 引用与 toolCallIds 集合引用。
 *
 * reducer/projector 保证未变节点引用相等，所以流式 delta 只会重渲染真正变化的节点（R3-2）。
 */
const MessageRow = memo(function MessageRow({
  node,
  toolCallIds,
}: {
  node: MessageNode;
  toolCallIds: ReadonlySet<string>;
}): ReactNode {
  return (
    <div className={styles.messageRow} data-node-id={node.id}>
      {renderMessage(node, toolCallIds)}
    </div>
  );
});

export function Transcript(): ReactNode {
  const messages = useAppStore((store) => store.messages);
  const notices = useAppStore((store) => store.state.notices);
  // 只在工具卡集合变化时换 Set 引用；避免每个 delta 让所有 AssistantMessage 重渲染。
  const toolCallIdsKey = useAppStore((store) =>
    store.messages
      .filter((node) => node.kind === "tool")
      .map((node) => node.toolCallId)
      .join("\u0000"),
  );
  const toolCallIds = useMemo(() => new Set(toolCallIdsKey.split("\u0000").filter(Boolean)), [toolCallIdsKey]);
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const [showJump, setShowJump] = useState(false);
  // 一次性确认（`transient`）只走 toast：消息流里的行是永久的，不能用来做"已完成"反馈。
  const streamNotices = useMemo(() => notices.filter((notice) => !notice.transient), [notices]);

  // 监听滚动位置：用户上滑后不再强制跟随。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onScroll = (): void => {
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
      atBottomRef.current = distance < BOTTOM_THRESHOLD_PX;
      if (atBottomRef.current) setShowJump(false);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, []);

  // 消息或通知变化时：跟随中则贴底，否则提示有新内容。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    if (atBottomRef.current) element.scrollTop = element.scrollHeight;
    else setShowJump(true);
  }, [messages, notices]);

  const isEmpty = messages.length === 0 && streamNotices.length === 0;

  return (
    <div
      className={styles.transcript}
      ref={containerRef}
      role="log"
      aria-live="polite"
      aria-label={t("transcript.aria")}
    >
      {isEmpty ? (
        <EmptyState />
      ) : (
        messages.map((node) => <MessageRow key={node.id} node={node} toolCallIds={toolCallIds} />)
      )}

      {streamNotices.map((notice) => (
        <div key={notice.id} className={cx(styles.systemNotice, notice.level === "warn" ? styles.warn : notice.level === "error" ? styles.error : "")}>
          {notice.text}
        </div>
      ))}

      {showJump ? (
        <button
          type="button"
          className={styles.jumpButton}
          onClick={() => {
            const element = containerRef.current;
            if (!element) return;
            element.scrollTop = element.scrollHeight;
            atBottomRef.current = true;
            setShowJump(false);
          }}
        >
          {t("transcript.jumpToBottom")}
        </button>
      ) : null}
    </div>
  );
}
