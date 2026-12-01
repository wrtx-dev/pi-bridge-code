/**
 * 引导页：pi 未安装 / 握手失败 / 没有工作区（ui-and-state.md §7 空态）。
 * 只提供可操作的动作，不出现红色异常栈。
 */
import { useState, type ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function Guide(): ReactNode {
  const guide = useAppStore((store) => store.state.guide);
  const t = useT();
  const [copied, setCopied] = useState(false);
  if (!guide) return null;

  const title =
    guide.reason === "pi-missing"
      ? t("guide.missing.title")
      : guide.reason === "no-workspace"
        ? t("guide.noWorkspace.title")
        : t("guide.handshake.title");
  const body =
    guide.reason === "pi-missing"
      ? t("guide.missing.body")
      : guide.reason === "no-workspace"
        ? t("guide.noWorkspace.body")
        : t("guide.handshake.body");

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(guide.installCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时用户仍能手动选中文本。
    }
  };

  return (
    <div className={styles.guide}>
      <div className={styles.guideTitle}>{title}</div>
      <div className={styles.guideBody}>{body}</div>

      {guide.reason !== "no-workspace" ? (
        <>
          <div className={styles.guideBody}>{t("guide.install")}</div>
          <div className={styles.installRow}>
            <code>{guide.installCommand}</code>
            <button type="button" className={styles.bannerLink} onClick={() => void copy()}>
              {copied ? t("guide.copied") : t("guide.copy")}
            </button>
          </div>
        </>
      ) : null}

      {guide.detail ? <pre className={styles.guideDetail}>{guide.detail}</pre> : null}

      <div className={styles.guideActions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={() => postToHost({ kind: "action", action: "detect" })}
        >
          {t("guide.detect")}
        </button>
        <button type="button" className={styles.button} onClick={() => postToHost({ kind: "action", action: "open-settings" })}>
          {t("guide.settings")}
        </button>
        <button type="button" className={styles.button} onClick={() => postToHost({ kind: "action", action: "open-output" })}>
          {t("guide.output")}
        </button>
      </div>
    </div>
  );
}
