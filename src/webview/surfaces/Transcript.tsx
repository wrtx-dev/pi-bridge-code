/**
 * 消息流：唯一的滚动容器（决策 D2）。
 *
 * - 只在用户停留在底部时自动跟随；否则显示"有新消息"按钮，避免抢滚动位置
 * - 系统提示（`addNotice/flash`）直接渲染在流内（D33），不再使用自研浮层 toast
 */
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageNode, Notice } from "../../shared/protocol";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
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

/** 系统提示行：直接渲染在消息流内（D33，替代浮层 toast）；warning/error 用左侧色边区分。 */
function NoticeRow({ notice }: { notice: Notice }): ReactNode {
  const levelClass =
    notice.level === "warn" ? styles.warn : notice.level === "error" ? styles.error : "";
  return (
    <div
      className={`${styles.systemNotice} ${levelClass}`.trim()}
      data-notice-id={notice.id}
      data-notice-level={notice.level}
    >
      {notice.text}
    </div>
  );
}

export function Transcript(): ReactNode {
  const messages = useAppStore((store) => store.messages);
  const notices = useAppStore((store) => store.state.notices);
  // 工具卡集合由 store 维护：只在工具节点变化时换 Set 引用，不再每次 delta 扫描全量消息（T184/T221）。
  const toolCallIds = useAppStore((store) => store.toolCallIds);
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const [showJump, setShowJump] = useState(false);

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

  // 消息变化时：跟随中则贴底，否则提示有新内容。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    if (atBottomRef.current) element.scrollTop = element.scrollHeight;
    else setShowJump(true);
  }, [messages, notices]);

  const isEmpty = messages.length === 0;

  return (
    <div
      className={styles.transcript}
      ref={containerRef}
      role="log"
      // 不在容器上 aria-live：流式 delta 会每帧重读整段（T184）；只交给显式播报。
      aria-live="off"
      aria-label={t("transcript.aria")}
    >
      {isEmpty ? (
        <EmptyState />
      ) : (
        messages.map((node) => <MessageRow key={node.id} node={node} toolCallIds={toolCallIds} />)
      )}
      {notices.map((notice) => (
        <NoticeRow key={notice.id} notice={notice} />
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
