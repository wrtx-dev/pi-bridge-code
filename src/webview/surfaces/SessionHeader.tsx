/**
 * 会话名条：VS Code 标题栏只放动作图标，会话名在这里显示（Cline 同款结构）。
 * 只有一行名字，按钮全部由 view/title 菜单提供。
 */
import type { ReactNode } from "react";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function SessionHeader(): ReactNode {
  const name = useAppStore((store) => store.state.identity.name);
  const sessionFile = useAppStore((store) => store.state.identity.sessionFile);
  const t = useT();

  return (
    <div className={styles.sessionBar} title={sessionFile ?? undefined}>
      {name ?? t("header.session.untitled")}
    </div>
  );
}
