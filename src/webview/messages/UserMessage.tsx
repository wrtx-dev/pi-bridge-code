/**
 * 用户消息：纯文本 + 图片数量标记。
 *
 * 选区已经以 fenced code block 形式进入文本，不需要再渲染 pill；
 * 图片只显示张数，避免把 base64 塞进 DOM。
 */
import type { ReactNode } from "react";
import { GOAL_MARKER } from "../../shared/constants";
import type { MessageNode } from "../../shared/protocol";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";

/**
 * `/pi-goal` 的 kickoff / 续跑：默认折叠成一行。
 *
 * 这些文本是宿主发的脚手架，不是用户说的话；pi RPC 没有 synthetic 通道，只能在渲染层
 * 收敛（点开后仍能看到完整提示词，导出与其它客户端也是原文）。
 */
function GoalMessage({ node }: { node: Extract<MessageNode, { kind: "user" }> }): ReactNode {
  const t = useT();
  const body = node.text.startsWith(GOAL_MARKER) ? node.text.slice(GOAL_MARKER.length) : node.text;
  const lines = body.split(/\r?\n/);
  const firstLine = lines[0] ?? "";
  const kickoff = firstLine.startsWith("A goal is now active");
  // 续跑提示词固定结构：第 0 行 Continue…，第 2 行 `Round: N/M`（避开 objective 里的同名行，T204）。
  const round = /^Round: (\d+)\/(\d+)$/.exec(lines[2] ?? "");
  const label = kickoff
    ? t("goal.foldedKickoff")
    : round
      ? t("goal.folded", { rounds: round[1] ?? "" })
      : t("goal.foldedContinue");
  return (
    <details className={styles.goalMessage} title={new Date(node.ts).toLocaleString()}>
      <summary>{label}</summary>
      <div className={styles.goalMessageBody}>{body}</div>
    </details>
  );
}

export function UserMessage({ node }: { node: Extract<MessageNode, { kind: "user" }> }): ReactNode {
  const t = useT();
  if (node.text.startsWith(GOAL_MARKER)) return <GoalMessage node={node} />;
  return (
    <div className={styles.user} title={new Date(node.ts).toLocaleString()}>
      {node.text}
      {node.imageCount ? (
        <div className={styles.userMeta}>{t("message.images", { count: node.imageCount })}</div>
      ) : null}
    </div>
  );
}
