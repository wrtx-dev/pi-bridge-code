/**
 * 审批模式快捷条（T26）：输入框上方一行三个入口，直接切设置页的同一组枚举。
 *
 * 每个入口显示当前模式，点击按该档允许的取值循环；不存在第二套布尔开关（D16）。
 */
import type { ReactNode } from "react";
import type { MessageKey } from "../../shared/i18n";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";

type Category = "write" | "bash" | "other";

/** 每一档的循环顺序；与 package.json 的 enum 保持一致。 */
const CYCLE: Record<Category, readonly string[]> = {
  write: ["preview", "perTool", "autoApprove", "auto"],
  bash: ["deny-dangerous", "confirm", "autoApprove", "auto"],
  other: ["off", "confirm", "autoApprove"],
};

/** 模式 → i18n key（设置页与快捷条共用同一套文案）。 */
const LABEL: Record<string, MessageKey> = {
  preview: "approval.mode.preview",
  perTool: "approval.mode.perTool",
  autoApprove: "approval.mode.autoApprove",
  auto: "approval.mode.auto",
  "deny-dangerous": "approval.mode.deny",
  confirm: "approval.mode.confirm",
  off: "approval.mode.off",
};

export function AutoApproveBar(): ReactNode {
  const t = useT();
  const approval = useAppStore((store) => store.state.settings.approval);
  const connection = useAppStore((store) => store.state.connection);
  const guide = useAppStore((store) => store.state.guide);

  if (guide !== null && connection !== "ready") return null;

  const items: Array<{ key: Category; label: string }> = [
    { key: "write", label: t("autoApprove.write") },
    { key: "bash", label: t("autoApprove.bash") },
    { key: "other", label: t("autoApprove.other") },
  ];

  const cycle = (key: Category): void => {
    const order = CYCLE[key];
    const index = order.indexOf(approval[key]);
    const next = order[(index + 1) % order.length] ?? order[0];
    if (next) postToHost({ kind: "approval/mode", key, value: next });
  };

  const active =
    approval.write === "autoApprove" ||
    approval.bash === "autoApprove" ||
    approval.other === "autoApprove";

  return (
    <div className={cx(styles.autoApproveBar, active ? styles.autoApproveActive : "")}>
      <span className={styles.autoApproveLabel} title={t("autoApprove.hint")}>
        {t("autoApprove.bar")}
      </span>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cx(styles.autoApproveChip, approval[item.key] === "autoApprove" ? styles.on : "")}
          title={t("autoApprove.hint")}
          onClick={() => cycle(item.key)}
        >
          {item.label} · {t(LABEL[approval[item.key]] ?? "approval.mode.off")}
        </button>
      ))}
    </div>
  );
}
