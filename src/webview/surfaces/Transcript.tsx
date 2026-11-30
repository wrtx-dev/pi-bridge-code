/**
 * 消息流：唯一的滚动容器（决策 D2）。
 *
 * - 只在用户停留在底部时自动跟随；否则显示"有新消息"按钮，避免抢滚动位置
 * - 系统通知（`notify`）也在这里留痕，保证不只靠会消失的 toast
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";
import { AssistantMessage } from "../messages/AssistantMessage";
import { DividerBlock } from "../messages/DividerBlock";
import { ErrorBlock } from "../messages/ErrorBlock";
import { UserMessage } from "../messages/UserMessage";
import { ToolCard } from "../tool-renderers/ToolCard";

/** 距底部多少像素内视为"跟随中"。 */
const BOTTOM_THRESHOLD_PX = 48;

/** 单条消息节点的分派；新增类型必须在这里有分支，否则渲染成占位。 */
function renderMessage(node: MessageNode): ReactNode {
  switch (node.kind) {
    case "user":
      return <UserMessage node={node} />;
    case "assistant":
      return <AssistantMessage node={node} />;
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

export function Transcript(): ReactNode {
  const messages = useAppStore((store) => store.messages);
  const notices = useAppStore((store) => store.state.notices);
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

  // 消息或通知变化时：跟随中则贴底，否则提示有新内容。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    if (atBottomRef.current) element.scrollTop = element.scrollHeight;
    else setShowJump(true);
  }, [messages, notices]);

  const isEmpty = messages.length === 0 && notices.length === 0;

  return (
    <div className={styles.transcript} ref={containerRef} role="log" aria-live="polite" aria-label="Transcript">
      {isEmpty ? (
        <div className={styles.empty}>
          <div className={styles.emptyTitle}>{t("transcript.empty.title")}</div>
          <div>{t("transcript.empty.body")}</div>
        </div>
      ) : (
        messages.map((node) => (
          <div key={node.id} data-node-id={node.id}>
            {renderMessage(node)}
          </div>
        ))
      )}

      {notices.map((notice) => (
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
