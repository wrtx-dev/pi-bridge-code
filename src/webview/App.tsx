/**
 * 侧边栏根组件：订阅宿主消息、按槽位渲染界面面。
 *
 * 唯一职责是组装；业务逻辑在宿主，交互意图通过 `postToHost` 发出。
 */
import { useEffect, type ReactNode } from "react";
import type { HostToWebview } from "../shared/protocol";
import { onHostMessage, postToHost } from "./bridge";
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
      store.applyOps(message.ops);
      return;
    case "composer/pill":
      store.addPill(message.pill);
      return;
    case "completion/result":
      store.setCompletion(message.requestId, message.items);
      return;
    case "composer/text": {
      // `set_editor_text` 不应吞掉用户已经写的内容。
      // TODO(M2): 改成"先确认再覆盖"（docs/rpc-adapter.md §5.3），M1 先保证不丢草稿。
      const current = store.composerText;
      store.setComposerText(current.trim().length === 0 ? message.text : `${current.trimEnd()}\n\n${message.text}`);
      return;
    }
    default:
      return;
  }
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
      {showGuide ? (
        <Guide />
      ) : (
        SIDEBAR_SURFACES.map(({ slot, component: Surface }) => <Surface key={slot} />)
      )}
    </div>
  );
}
