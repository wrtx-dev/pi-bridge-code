/**
 * 输入区：自动增高、Enter 发送、运行中显示停止。
 *
 * M1 只支持"发送 / 停止"；运行中插入 steer、`!` 直通 shell、`@` `/` 补全都在 M2。
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

const MAX_TEXTAREA_HEIGHT_PX = 160;

export function Composer(): ReactNode {
  const state = useAppStore((store) => store.state);
  const value = useAppStore((store) => store.composerText);
  const setValue = useAppStore((store) => store.setComposerText);
  const t = useT();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const running = state.run === "running" || state.run === "waiting-user";
  const disabled = state.connection === "missing" || state.connection === "crashed";
  const canSend = state.connection === "ready" && value.trim().length > 0 && !running;

  // 自动增高：最多 8 行左右，再高就内部滚动。
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
  }, [value]);

  const send = (): void => {
    const text = value.trim();
    if (!text || state.connection !== "ready" || running) return;
    postToHost({ kind: "prompt", text });
    setValue("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  const disabledHint =
    state.connection === "missing"
      ? t("composer.disabled.missing")
      : state.connection === "crashed"
        ? t("composer.disabled.crashed")
        : state.connection === "starting"
          ? t("composer.disabled.connecting")
          : t("composer.enabledHint");

  return (
    <div className={styles.composer}>
      <textarea
        ref={textareaRef}
        className={styles.textarea}
        value={value}
        placeholder={t("composer.placeholder")}
        disabled={disabled}
        rows={2}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        aria-label={t("composer.placeholder")}
      />
      <div className={styles.actionRow}>
        <span className={styles.hint} title={disabledHint}>
          {disabledHint}
        </span>
        {running ? (
          <button type="button" className={styles.button} onClick={() => postToHost({ kind: "abort" })}>
            ■ {t("composer.stop")}
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            disabled={!canSend}
            onClick={send}
          >
            {t("composer.send")}
          </button>
        )}
      </div>
    </div>
  );
}
