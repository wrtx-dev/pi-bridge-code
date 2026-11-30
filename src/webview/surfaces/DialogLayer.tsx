/**
 * 扩展交互层：内联卡 / 抽屉（D13、docs/rpc-adapter.md §5.2）。
 *
 * 形态由客户端按信息量决定，不由扩展指定：
 * - `select` 选项 ≤5 且每项 <24 字符 → 内联卡
 * - 其余 `select`（长列表 / 长文案）→ 底部抽屉，可拖拽高度
 * - `confirm` / `input` / `editor` → 内联卡（editor 的编辑器面板在后续迭代升级）
 *
 * 任何时刻只有队首可见；`role="dialog"` + `aria-modal="false"`，不抢焦点。
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DialogRequest, DialogResponse } from "../../shared/protocol";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

type SelectDialog = Extract<DialogRequest, { method: "select" }>;

/** 按 §5.2 的规则选择呈现形态；导出便于单测。 */
export function choosePresentation(request: DialogRequest): "inline" | "drawer" {
  if (request.method !== "select") return "inline";
  if (request.options.length > 5) return "drawer";
  return request.options.some((option) => option.length >= 24) ? "drawer" : "inline";
}

export function DialogLayer(): ReactNode {
  const dialogs = useAppStore((store) => store.state.dialogs);
  const head = dialogs[0];
  if (!head) return null;
  const pending = dialogs.length - 1;
  // key 用请求 id：切到下一个请求时本地输入状态必须清空，避免串台。
  return choosePresentation(head) === "drawer" && head.method === "select" ? (
    <SelectDrawer key={head.id} request={head} pending={pending} />
  ) : (
    <DialogCard key={head.id} request={head} pending={pending} />
  );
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

/** 底部抽屉：长列表专用，高度可拖拽（默认 45%，范围 30–80%），底部动作固定。 */
function SelectDrawer({ request, pending }: { request: SelectDialog; pending: number }): ReactNode {
  const t = useT();
  const [selected, setSelected] = useState(0);
  const [height, setHeight] = useState(45);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const respond = (response: DialogResponse): void => {
    postToHost({ kind: "dialog/respond", id: request.id, response });
  };
  const cancel = (): void => postToHost({ kind: "dialog/dismiss", id: request.id });

  // 拖拽期间监听 window：指针移出手柄区域后仍能继续调整。
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = ((drag.startY - event.clientY) / window.innerHeight) * 100;
      setHeight(Math.min(80, Math.max(30, drag.startHeight + delta)));
    };
    const onUp = (): void => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((value) => (value + 1) % request.options.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((value) => (value - 1 + request.options.length) % request.options.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const option = request.options[selected];
      if (option !== undefined) respond({ value: option });
    }
  };

  return (
    <div
      className={styles.drawer}
      style={{ height: `${height}%` }}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`drawer-title-${request.id}`}
      onKeyDown={onKeyDown}
      tabIndex={0}
    >
      <div
        className={styles.drawerHandle}
        role="separator"
        aria-orientation="horizontal"
        aria-label="resize"
        tabIndex={0}
        onPointerDown={(event) => {
          dragRef.current = { startY: event.clientY, startHeight: height };
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setHeight((value) => Math.min(80, value + (event.shiftKey ? 32 : 8)));
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setHeight((value) => Math.max(30, value - (event.shiftKey ? 32 : 8)));
          }
        }}
      />

      <div className={styles.drawerHeader}>
        <span className={styles.dialogTitle} id={`drawer-title-${request.id}`}>
          {request.title}
        </span>
        {pending > 0 ? <span>{t("dialog.pending", { count: pending })}</span> : null}
      </div>

      <div className={styles.drawerBody} role="listbox">
        {request.options.map((option, index) => (
          <button
            key={`${option}-${index}`}
            type="button"
            role="option"
            aria-selected={index === selected}
            className={cx(styles.drawerOption, index === selected ? styles.selected : "")}
            onMouseEnter={() => setSelected(index)}
            onClick={() => respond({ value: option })}
          >
            {option}
          </button>
        ))}
      </div>

      <div className={styles.drawerFooter}>
        <span className={styles.hint}>
          {selected + 1} / {request.options.length}
        </span>
        <button type="button" className={styles.button} onClick={cancel}>
          {t("dialog.select.cancel")}
        </button>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={() => {
            const option = request.options[selected];
            if (option !== undefined) respond({ value: option });
          }}
        >
          {t("dialog.confirm.yes")}
        </button>
      </div>
    </div>
  );
}
