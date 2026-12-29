/**
 * 消息流：唯一的滚动容器（决策 D2）。
 *
 * - 只在用户停留在底部时自动跟随；否则显示"有新消息"按钮，避免抢滚动位置
 * - 系统提示（`addNotice/flash`）直接渲染在流内（D33），不再使用自研浮层 toast
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MessageNode, Notice } from "../../shared/protocol";
import { useT } from "../i18n";
import { noticeKey, useVisibleNotices } from "../notices";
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

/** 把系统提示按创建时锚点（afterId，缺省=最前）插入消息时间线；保持消息原本顺序。 */
function buildTimeline(
  messages: readonly MessageNode[],
  notices: readonly Notice[],
): Array<{ key: string; kind: "message"; node: MessageNode } | { key: string; kind: "notice"; notice: Notice }> {
  type Item = { key: string; kind: "message"; node: MessageNode } | { key: string; kind: "notice"; notice: Notice };
  const items: Item[] = [];
  if (notices.length === 0) {
    for (const node of messages) items.push({ key: `node-${node.id}`, kind: "message", node });
    return items;
  }
  const byAnchor = new Map<string, Notice[]>();
  const unanchored: Notice[] = [];
  const messageIds = new Set(messages.map((node) => node.id));
  for (const notice of notices) {
    // 无锚点或锚点已被裁剪/重置（如 transcript 丢弃前 200 条）：归入流最前，与“无消息=最前”一致。
    if (!notice.afterId || !messageIds.has(notice.afterId)) {
      unanchored.push(notice);
      continue;
    }
    const list = byAnchor.get(notice.afterId);
    if (list) list.push(notice);
    else byAnchor.set(notice.afterId, [notice]);
  }
  for (const notice of unanchored) {
    items.push({ key: `notice-${noticeKey(notice)}`, kind: "notice", notice });
  }
  for (const node of messages) {
    items.push({ key: `node-${node.id}`, kind: "message", node });
    const anchored = byAnchor.get(node.id);
    if (!anchored) continue;
    for (const notice of anchored) {
      items.push({ key: `notice-${noticeKey(notice)}`, kind: "notice", notice });
    }
  }
  return items;
}

export function Transcript(): ReactNode {
  const messages = useAppStore((store) => store.messages);
  const rawNotices = useAppStore((store) => store.state.notices);
  const notices = useVisibleNotices(rawNotices);
  // 工具卡集合由 store 维护：只在工具节点变化时换 Set 引用，不再每次 delta 扫描全量消息（T184/T221）。
  const toolCallIds = useAppStore((store) => store.toolCallIds);
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const lastMessagesRef = useRef(messages);
  const lastNoticeIdsRef = useRef<ReadonlySet<string>>(new Set());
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

  // 消息变化或新系统提示到达时：在底部就跟随，否则提示有新内容；过期消失不触发跳转提示。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const messagesChanged = messages !== lastMessagesRef.current;
    const prevNoticeIds = lastNoticeIdsRef.current;
    let noticesAdded = false;
    let idsChanged = notices.length !== prevNoticeIds.size;
    for (const notice of notices) {
      if (!prevNoticeIds.has(noticeKey(notice))) {
        noticesAdded = true;
        idsChanged = true;
      }
    }
    lastMessagesRef.current = messages;
    if (idsChanged) lastNoticeIdsRef.current = new Set(notices.map(noticeKey));
    if (!messagesChanged && !noticesAdded) return;
    if (atBottomRef.current) element.scrollTop = element.scrollHeight;
    else setShowJump(true);
  }, [messages, notices]);

  const timeline = useMemo(() => buildTimeline(messages, notices), [messages, notices]);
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
      {isEmpty ? <EmptyState /> : null}
      {timeline.map((item) =>
        item.kind === "message" ? (
          <MessageRow key={item.key} node={item.node} toolCallIds={toolCallIds} />
        ) : (
          <NoticeRow key={item.key} notice={item.notice} />
        ),
      )}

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
