/**
 * 头部：会话名、模型、thinking、上下文占用 + 动作入口（原型的 ①）。
 *
 * 数据全部来自 VM（status-surfaces.md）：这里不调用任何 RPC，也不自己算百分比。
 */
import type { ReactNode } from "react";
import { formatPercent } from "../../shared/format";
import type { ThinkingLevel } from "../../shared/protocol";
import { useT } from "../i18n";
import { postToHost } from "../bridge";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

export function Header(): ReactNode {
  const state = useAppStore((store) => store.state);
  const t = useT();

  const name = state.identity.name ?? t("header.session.untitled");
  const model = state.model;
  // stats 存在但 context 为 null（压缩后 / 无模型）时要显示 `—`，不能直接省略。
  const percent = state.stats === null ? undefined : (state.stats.context?.percent ?? null);
  const runDot =
    state.run === "waiting-user" ? styles.waiting : state.run === "running" ? styles.running : "";

  return (
    <header className={styles.header}>
      <div className={styles.headerTop}>
        <span
          className={cx(styles.sessionName, state.identity.name ? "" : styles.muted)}
          title={state.identity.sessionFile ?? undefined}
        >
          {name}
        </span>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.iconButton}
            title={t("header.action.newSession")}
            aria-label={t("header.action.newSession")}
            onClick={() => postToHost({ kind: "action", action: "new-session" })}
          >
            ＋
          </button>
          <button
            type="button"
            className={styles.iconButton}
            title={t("header.action.restart")}
            aria-label={t("header.action.restart")}
            onClick={() => postToHost({ kind: "action", action: "restart" })}
          >
            ⟳
          </button>
          <button
            type="button"
            className={styles.iconButton}
            title={t("header.action.settings")}
            aria-label={t("header.action.settings")}
            onClick={() => postToHost({ kind: "action", action: "open-settings" })}
          >
            ⚙
          </button>
        </div>
      </div>

      <div className={styles.chips}>
        {state.models.length > 0 ? (
          <select
            className={styles.select}
            aria-label="model"
            title={model ? `${model.provider}/${model.id}` : t("header.model.none")}
            value={model ? `${model.provider}/${model.id}` : ""}
            onChange={(event) => {
              const [provider = "", ...rest] = event.target.value.split("/");
              postToHost({ kind: "set-model", provider, modelId: rest.join("/") });
            }}
          >
            {model ? null : <option value="">{t("header.model.none")}</option>}
            {state.models.map((item) => (
              <option key={`${item.provider}/${item.id}`} value={`${item.provider}/${item.id}`}>
                {item.name}
              </option>
            ))}
          </select>
        ) : (
          <span className={styles.chip}>{model ? model.name : t("header.model.none")}</span>
        )}

        {state.thinking.available.length > 0 ? (
          <select
            className={styles.select}
            aria-label="thinking"
            title={
              state.thinking.available.length <= 1
                ? t("notice.noThinking")
                : t("header.thinking", { level: state.thinking.current ?? "off" })
            }
            disabled={state.thinking.available.length <= 1}
            value={state.thinking.current ?? state.thinking.available[0] ?? "off"}
            onChange={(event) => {
              postToHost({ kind: "set-thinking", level: event.target.value as ThinkingLevel });
            }}
          >
            {state.thinking.available.map((level) => (
              <option key={level} value={level}>
                {t("header.thinking", { level })}
              </option>
            ))}
          </select>
        ) : state.thinking.current ? (
          <span className={styles.chip}>{t("header.thinking", { level: state.thinking.current })}</span>
        ) : null}

        {percent !== undefined ? (
          <span className={cx(styles.chip, typeof percent === "number" && percent >= 80 ? styles.warn : "")}>
            {t("header.context", { value: formatPercent(percent) })}
          </span>
        ) : null}

        {state.run !== "idle" ? (
          <span className={styles.chip}>
            <span className={cx(styles.dot, runDot)} />
            {t(
              state.run === "running"
                ? "state.running"
                : state.run === "waiting-user"
                  ? "state.waiting"
                  : "state.aborted",
            )}
          </span>
        ) : null}

        {state.chips.map((chip) => (
          <span key={chip.key} className={styles.chip} title={chip.key}>
            {chip.text}
          </span>
        ))}

        {state.dialogs.length > 1 ? (
          <span className={styles.chip}>{t("dialog.pending", { count: state.dialogs.length - 1 })}</span>
        ) : null}
      </div>
    </header>
  );
}
