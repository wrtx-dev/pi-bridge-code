/**
 * 扩展交互的内联卡形态（D13）：`confirm` / `select` / `input` / `editor` 的队首。
 *
 * - `role="dialog"` + `aria-modal="false"`：不阻塞页面其余部分，也不抢焦点
 * - Esc = 取消（回 `{cancelled:true}`），不是"空串"或 `confirmed:false`
 * - 队列长度 > 1 时显示"还有 N 个待处理"
 * TODO(M2): 长列表升格为抽屉、`editor` 进编辑器面板（docs/rpc-adapter.md §5.2）。
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import type { DialogRequest, DialogResponse } from "../../shared/protocol";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function DialogLayer(): ReactNode {
  const dialogs = useAppStore((store) => store.state.dialogs);
  const head = dialogs[0];
  if (!head) return null;
  // key 用请求 id：换到下一个请求时本地输入状态必须清空，避免串台。
  return <DialogCard key={head.id} request={head} pending={dialogs.length - 1} />;
}

function DialogCard({ request, pending }: { request: DialogRequest; pending: number }): ReactNode {
  const t = useT();
  const [text, setText] = useState(request.method === "editor" ? (request.prefill ?? "") : "");
  const [selected, setSelected] = useState(0);
  const [emptyConfirm, setEmptyConfirm] = useState(false);

  const respond = (response: DialogResponse): void => {
    postToHost({ kind: "dialog/respond", id: request.id, response });
  };
  const cancel = (): void => postToHost({ kind: "dialog/dismiss", id: request.id });

  const onCardKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Esc 在整个卡片内都生效；方向键/Enter 只在卡片自身获得焦点时生效，
    // 否则按 Enter 激活"取消"按钮时会被卡片抢先选中某个选项。
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (request.method !== "select" || request.options.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((value) => (value + 1) % request.options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((value) => (value - 1 + request.options.length) % request.options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = request.options[selected];
      if (option !== undefined) respond({ value: option });
    }
  };

  return (
    <div
      className={styles.dialogCard}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`dialog-title-${request.id}`}
      tabIndex={0}
      onKeyDown={onCardKeyDown}
    >
      <div className={styles.dialogHeader}>
        <span>{t("dialog.heading")}</span>
        {pending > 0 ? <span>{t("dialog.pending", { count: pending })}</span> : null}
      </div>

      <div className={styles.dialogTitle} id={`dialog-title-${request.id}`}>
        {request.title}
      </div>

      {request.method === "confirm" && request.message ? (
        <div className={styles.dialogMessage}>{request.message}</div>
      ) : null}

      {request.method === "select" ? (
        <div className={styles.dialogOptions}>
          {request.options.map((option, index) => (
            <button
              key={`${option}-${index}`}
              type="button"
              className={`${styles.dialogOption} ${index === selected ? styles.selected : ""}`}
              onClick={() => respond({ value: option })}
              onMouseEnter={() => setSelected(index)}
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}

      {request.method === "input" ? (
        <input
          className={styles.dialogInput}
          value={text}
          placeholder={request.placeholder}
          onChange={(event) => {
            setText(event.target.value);
            setEmptyConfirm(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
              return;
            }
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (text.length === 0 && !emptyConfirm) {
              setEmptyConfirm(true);
              return;
            }
            respond({ value: text });
          }}
        />
      ) : null}

      {request.method === "editor" ? (
        <textarea
          className={styles.dialogTextarea}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
              return;
            }
            // 多行编辑用 ⌘/Ctrl+Enter 提交，Enter 留给换行。
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              respond({ value: text });
            }
          }}
        />
      ) : null}

      {emptyConfirm ? <div className={styles.dialogMessage}>{t("dialog.input.emptyConfirm")}</div> : null}

      <div className={styles.dialogRow}>
        <button type="button" className={styles.button} onClick={cancel}>
          {t("dialog.select.cancel")}
        </button>

        {request.method === "confirm" ? (
          <>
            <button type="button" className={styles.button} onClick={() => respond({ confirmed: false })}>
              {t("dialog.confirm.no")}
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              onClick={() => respond({ confirmed: true })}
            >
              {t("dialog.confirm.yes")}
            </button>
          </>
        ) : null}

        {request.method === "select" ? (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            disabled={request.options.length === 0}
            onClick={() => {
              const option = request.options[selected];
              if (option !== undefined) respond({ value: option });
            }}
          >
            {t("dialog.confirm.yes")}
          </button>
        ) : null}

        {request.method === "input" ? (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={() => {
              if (text.length === 0 && !emptyConfirm) {
                setEmptyConfirm(true);
                return;
              }
              respond({ value: text });
            }}
          >
            {emptyConfirm ? t("dialog.input.emptyConfirm") : t("dialog.input.submit")}
          </button>
        ) : null}

        {request.method === "editor" ? (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={() => respond({ value: text })}
          >
            {t("dialog.editor.submit")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
