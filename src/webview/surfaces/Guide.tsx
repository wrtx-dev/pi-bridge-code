/**
 * 引导页：pi 未安装 / 握手失败 / 启动失败 / 没有工作区（ui-and-state.md §7 空态）。
 * 只提供可操作的动作，不出现红色异常栈。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function Guide(): ReactNode {
  const guide = useAppStore((store) => store.state.guide);
  const t = useT();
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    return () => {
      aliveRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);
  if (!guide) return null;

  const title =
    guide.reason === "pi-missing"
      ? t("guide.missing.title")
      : guide.reason === "no-workspace"
        ? t("guide.noWorkspace.title")
        : guide.reason === "startup-failed"
          ? t("guide.startup.title")
          : t("guide.handshake.title");
  const body =
    guide.reason === "pi-missing"
      ? t("guide.missing.body")
      : guide.reason === "no-workspace"
        ? t("guide.noWorkspace.body")
        : guide.reason === "startup-failed"
          ? t("guide.startup.body")
          : t("guide.handshake.body");

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(guide.installCommand);
      if (!aliveRef.current) return;
      setCopied("ok");
    } catch {
      if (!aliveRef.current) return;
      setCopied("failed");
    }
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied("idle"), 1500);
  };

  return (
    <div className={styles.guide}>
      <div className={styles.guideTitle}>{title}</div>
      <div className={styles.guideBody}>{body}</div>

      {guide.reason === "pi-missing" ? (
        <>
          <div className={styles.guideBody}>{t("guide.install")}</div>
          <div className={styles.installRow}>
            <code>{guide.installCommand}</code>
            <button type="button" className={styles.bannerLink} onClick={() => void copy()}>
              {copied === "ok" ? t("guide.copied") : copied === "failed" ? t("message.copyFailed") : t("guide.copy")}
            </button>
          </div>
        </>
      ) : null}

      {guide.reason !== "startup-failed" && guide.detail ? (
        <pre className={styles.guideDetail}>{guide.detail}</pre>
      ) : null}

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
