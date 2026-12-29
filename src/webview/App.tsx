/**
 * 侧边栏根组件：订阅宿主消息、按槽位渲染界面面。
 *
 * 唯一职责是组装；业务逻辑在宿主，交互意图通过 `postToHost` 发出。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HostToWebview } from "../shared/protocol";
import { onHostMessage, postToHost } from "./bridge";
import { useT } from "./i18n";
import { noticeKey, useVisibleNotices } from "./notices";
import { useAppStore } from "./state/store";
import { Guide } from "./surfaces/Guide";
import { SIDEBAR_SURFACES } from "./surfaces/registry";
import styles from "./styles/app.module.css";

/** 把宿主消息落到渲染副本上；不认识的消息由 bridge 层过滤。 */
function applyHostMessage(message: HostToWebview): void {
  const store = useAppStore.getState();
  switch (message.kind) {
    case "state":
      store.setState(message.state);
      return;
    case "transcript":
      // 跳号/越界说明补丁丢了：立刻要一份全量，避免消息流永久少一条。
      if (!store.applyOps(message.ops, message.rev)) postToHost({ kind: "webview/resync" });
      return;
    case "composer/pill":
      store.addPill(message.pill);
      return;
    case "completion/result":
      store.setCompletion(message.requestId, message.items);
      return;
    case "tool/thumbnail":
      store.setThumbnail(message.requestId, message.dataUrl);
      return;
    case "composer/append":
      store.appendComposerText(message.text);
      return;
    case "composer/mention":
      store.insertMention(message.path);
      return;
    case "composer/text":
      // `set_editor_text`：空输入框直接写入；有草稿时先确认（rpc-adapter.md §5.3）。
      store.receiveHostText(message.text);
      return;
    default:
      return;
  }
}

/** 运行态变化用 assertive 区域播报；视觉上隐藏，读屏器可听到。 */
function StatusAnnouncer(): ReactNode {
  const run = useAppStore((store) => store.state.run);
  const t = useT();
  const text =
    run === "running"
      ? t("state.running")
      : run === "waiting-user"
        ? t("state.waiting")
        : run === "aborted"
          ? t("state.aborted")
          : "";
  return (
    <div className={styles.srOnly} aria-live="assertive" aria-atomic="true">
      {text}
    </div>
  );
}

/** 系统提示（消息流内 NoticeRow）的读屏播报：只播报新出现提示，过期时不回退重播旧提示（D33）。 */
function NoticeAnnouncer(): ReactNode {
  const notices = useAppStore((store) => store.state.notices);
  const visible = useVisibleNotices(notices);
  const seenRef = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState<{ key: string; text: string } | null>(null);

  useEffect(() => {
    const fresh = visible.filter((notice) => !seenRef.current.has(noticeKey(notice)));
    // 只保留当前可见的 key，不让已过期/已移除提示永久占内存。
    seenRef.current = new Set(visible.map(noticeKey));
    if (fresh.length > 0) {
      const latest = fresh[fresh.length - 1];
      if (latest) setAnnouncement({ key: noticeKey(latest), text: latest.text });
      return;
    }
    // 当前播报的提示过期后清空区域，不回退去播报更早的常驻错误（那会重复打断读屏）。
    if (announcement && !visible.some((notice) => noticeKey(notice) === announcement.key)) {
      setAnnouncement(null);
    }
  }, [visible, announcement]);

  return (
    <div className={styles.srOnly} aria-live="polite" aria-atomic="true">
      {announcement ? <span key={announcement.key}>{announcement.text}</span> : null}
    </div>
  );
}

export function App(): ReactNode {
  const connection = useAppStore((store) => store.state.connection);
  const guide = useAppStore((store) => store.state.guide);

  useEffect(() => {
    // 先订阅再报到：宿主收到 ready 才会发第一帧快照。
    const unsubscribe = onHostMessage(applyHostMessage);
    postToHost({ kind: "webview/ready" });
    return unsubscribe;
  }, []);

  const showGuide = guide !== null && connection !== "ready";

  return (
    <div className={styles.app}>
      <StatusAnnouncer />
      <NoticeAnnouncer />
      {showGuide ? (
        <Guide />
      ) : (
        SIDEBAR_SURFACES.map(({ slot, component: Surface }) => <Surface key={slot} />)
      )}
    </div>
  );
}
