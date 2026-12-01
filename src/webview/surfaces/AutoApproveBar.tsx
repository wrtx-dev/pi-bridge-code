/**
 * 自动批复快捷开关（T26）：输入框上方一行三个开关，参考 Cline 的 auto-approve bar。
 *
 * 只负责发意图（`auto-approve/set`），真正的写入与状态刷新在宿主；
 * 开关的选中态读 `state.settings.autoApprove`，与状态抽屉/设置面板是同一份状态（D16）。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";

export function AutoApproveBar(): ReactNode {
  const t = useT();
  const auto = useAppStore((store) => store.state.settings.autoApprove);
  const connection = useAppStore((store) => store.state.connection);
  const guide = useAppStore((store) => store.state.guide);

  // 未连上（引导页）时不显示：那时连提案都不会有。
  if (guide !== null && connection !== "ready") return null;

  const items: Array<{ key: "write" | "bash" | "other"; label: string }> = [
    { key: "write", label: t("autoApprove.write") },
    { key: "bash", label: t("autoApprove.bash") },
    { key: "other", label: t("autoApprove.other") },
  ];

  const toggle = (key: "write" | "bash" | "other"): void => {
    postToHost({ kind: "auto-approve/set", write: auto.write, bash: auto.bash, other: auto.other, [key]: !auto[key] });
  };

  const active = auto.write || auto.bash || auto.other;

  return (
    <div className={cx(styles.autoApproveBar, active ? styles.autoApproveActive : "")}>
      <span className={styles.autoApproveLabel} title={t("autoApprove.hint")}>
        {t("autoApprove.bar")}
      </span>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cx(styles.autoApproveChip, auto[item.key] ? styles.on : "")}
          aria-pressed={auto[item.key]}
          title={t("autoApprove.hint")}
          onClick={() => toggle(item.key)}
        >
          {auto[item.key] ? "✓ " : ""}
          {item.label}
        </button>
      ))}
    </div>
  );
}
