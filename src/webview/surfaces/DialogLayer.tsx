/**
 * 扩展交互层：内联卡 / 抽屉（D13、docs/rpc-adapter.md §5.2）。
 *
 * 形态由客户端按信息量决定，不由扩展指定：
 * - `select` 选项 ≤5 且每项 <24 字符且标题不超长 → 内联卡
 * - 其余 `select`（长列表 / 长文案 / 长标题）→ 底部抽屉，可拖拽高度
 * - `confirm` / `input` / `editor` → 内联卡（editor 的编辑器面板在后续迭代升级）
 *
 * 长内容一律有界：标题超长折叠、卡片/抽屉内部滚动（D32，ui-and-state §4.6）。
 * 任何时刻只有队首可见；`role="dialog"` + `aria-modal="false"`，不抢焦点。
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DialogRequest, DialogResponse } from "../../shared/protocol";
import { postToHost } from "../bridge";
import { isImeComposing } from "../ime";
import { encodeAskAnswers, type AskFormAnswers } from "../../shared/ask-form";
import { serializeMultiSelect } from "../../shared/multi-select";
import { useT, type TFn } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

type SelectDialog = Extract<DialogRequest, { method: "select" }>;

/** 标题超过这些阈值后折叠，避免扩展把整段草案铺满视口（D32）。 */
const TITLE_COLLAPSE_LINES = 3;
const TITLE_COLLAPSE_CHARS = 160;

/**
 * 判断扩展标题是否需要折叠。
 *
 * `select` 形态选择与 `DialogTitle` 共用同一判断，避免「判为长标题但没折叠」的漂移。
 */
export function isLongTitle(title: string): boolean {
  // 按码点计数，与首行预览截断一致（emoji/生僻字不会因 UTF-16 双单元被误判）。
  return title.split("\n").length > TITLE_COLLAPSE_LINES || Array.from(title).length > TITLE_COLLAPSE_CHARS;
}

/** 审批选项的展示文案；发送时永远使用 guard 给的原始字符串。 */
function optionLabel(option: string, t: TFn): string {
  if (option === "Apply") return t("approval.apply");
  if (option === "Reject") return t("approval.reject");
  if (option === "Apply all") return t("approval.applyAll");
  // 危险命令（T25）：运行 / 仍然运行 / 编辑后运行。
  if (option === "Run") return t("approval.run");
  if (option === "Run anyway") return t("approval.runAnyway");
  if (option === "Edit & run") return t("approval.editRun");
  return option;
}

/** 按 §5.2 的规则选择呈现形态；`layout` 允许用户强制 inline/drawer。 */
export function choosePresentation(
  request: DialogRequest,
  layout: "auto" | "inline" | "drawer" = "auto",
): "inline" | "drawer" {
  if (request.method !== "select") return "inline";
  if (layout === "inline") return "inline";
  if (layout === "drawer") return "drawer";
  if (isLongTitle(request.title)) return "drawer";
  if (request.options.length > 5) return "drawer";
  return request.options.some((option) => Array.from(option).length >= 24) ? "drawer" : "inline";
}

/**
 * 渲染扩展请求标题：保留原始换行；过长时只显示首个非空行，其余折叠进可滚动的 `<details>`。
 *
 * 扩展会把整段问题 / 草案 / 选项 / preview 塞进 title（T96 / T252），直接铺开会把选项与输入框
 * 顶出视口；折叠后首行仍作为可读摘要，完整内容与卡片/抽屉的滚动区配合使用。
 */
function DialogTitle({ id, title }: { id?: string; title: string }): ReactNode {
  const t = useT();
  if (!isLongTitle(title)) {
    return (
      <div className={styles.dialogTitle} id={id}>
        {title}
      </div>
    );
  }
  const rawFirst = title.split("\n").find((line) => line.trim().length > 0) ?? title;
  // 单行巨型标题（没有换行）不能把整段再塞进首行预览；按码点截断（代理对不拆开），
  // 留一个位置给省略号，保证预览不超过 160 个码点。
  const rawFirstChars = Array.from(rawFirst);
  const firstLine =
    rawFirstChars.length > TITLE_COLLAPSE_CHARS
      ? `${rawFirstChars.slice(0, TITLE_COLLAPSE_CHARS - 1).join("")}…`
      : rawFirst;
  return (
    <div className={styles.dialogTitle}>
      <div className={styles.dialogTitleLead} id={id}>
        {firstLine}
      </div>
      <details className={styles.dialogTitleMore}>
        <summary>{t("dialog.title.showFull")}</summary>
        <div className={styles.dialogTitleBody}>{title}</div>
      </details>
    </div>
  );
}

export function DialogLayer(): ReactNode {
  const dialogs = useAppStore((store) => store.state.dialogs);
  const layout = useAppStore((store) => store.state.settings.extensionUiLayout);
  const t = useT();
  const head = dialogs[0];
  const headId = head?.id;
  const [announcement, setAnnouncement] = useState("");
  // 新请求出现时用 assertive 区域播报一次，不抢焦点（ui-and-state §4.6，T244）。
  useEffect(() => {
    if (!headId) return;
    setAnnouncement("");
    const timer = setTimeout(() => setAnnouncement(t("dialog.announce")), 0);
    return () => clearTimeout(timer);
  }, [headId, t]);
  if (!head) return null;
  const pending = dialogs.length - 1;
  const presentation = head.method === "select" ? choosePresentation(head, layout) : "inline";
  const content =
    head.method === "askForm" ? (
      <AskForm key={head.id} request={head} pending={pending} />
    ) : presentation === "drawer" && head.method === "select" ? (
      <SelectDrawer key={head.id} request={head} pending={pending} />
    ) : (
      <DialogCard key={head.id} request={head} pending={pending} />
    );
  return (
    <>
      <div className={styles.srOnly} aria-live="assertive" aria-atomic="true">
        {announcement}
      </div>
      {presentation === "drawer" ? content : <div className={styles.dialogSlot}>{content}</div>}
    </>
  );
}

/** Pi Bridge 问卷：一次展示多题，选项 + 可选自由输入。 */
function AskForm({
  request,
  pending,
}: {
  request: Extract<DialogRequest, { method: "askForm" }>;
  pending: number;
}): ReactNode {
  const t = useT();
  const [answers, setAnswers] = useState<AskFormAnswers>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);

  const questions = request.questions;
  // 1–2 题一屏看完；3 题以上用向导，避免长选项/预览把卡片撑爆。
  const wizard = questions.length >= 3;
  const total = questions.length;
  const summary = wizard && step >= total;
  const current = questions[Math.min(step, total - 1)];

  const choose = (id: string, label: string, multi: boolean): void => {
    setCustom((current) => {
      if (current[id] === undefined) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setAnswers((current) => {
      if (!multi) return { ...current, [id]: label };
      const list = Array.isArray(current[id]) ? (current[id] as string[]) : [];
      return {
        ...current,
        [id]: list.includes(label) ? list.filter((item) => item !== label) : [...list, label],
      };
    });
  };

  const valueOf = (id: string): string | string[] | undefined => {
    const text = custom[id]?.trim() ?? "";
    return text || answers[id];
  };

  const submit = (): void => {
    const result = Object.create(null) as AskFormAnswers;
    for (const question of questions) {
      const value = valueOf(question.id);
      if (value !== undefined) result[question.id] = value;
    }
    postToHost({ kind: "dialog/respond", id: request.id, response: { value: encodeAskAnswers(result) } });
  };

  const cancel = (): void => postToHost({ kind: "dialog/dismiss", id: request.id });

  const renderQuestion = (question: NonNullable<typeof current>): ReactNode => {
    const multi = question.multiSelect === true;
    const chosen = answers[question.id];
    return (
      <div key={question.id} className={styles.dialogQuestion}>
        {question.header ? <div className={styles.dialogHeader}>{question.header}</div> : null}
        <DialogTitle id={`ask-q-${request.id}-${question.id}`} title={question.question} />
        {question.options.length > 0 ? (
          <div className={styles.dialogCheckboxes} role="group" aria-label={question.question}>
            {question.options.map((option) => {
              const selected = multi
                ? Array.isArray(chosen) && chosen.includes(option.label)
                : chosen === option.label;
              return (
                <label key={option.label} className={styles.dialogCheckbox}>
                  <input
                    type={multi ? "checkbox" : "radio"}
                    // 每题独立 radio 组（T154）：不设 name 时同一表单的多道单选题会互相取消选中
                    name={multi ? undefined : `ask-${question.id}`}
                    checked={selected}
                    onChange={() => choose(question.id, option.label, multi)}
                  />
                  <span className={styles.dialogCheckboxText}>
                    <span>{option.label}</span>
                    {option.description ? (
                      <span className={styles.dialogCheckboxDesc}>{option.description}</span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
        ) : null}
        {question.allowOther ? (
          <input
            className={styles.dialogInput}
            value={custom[question.id] ?? ""}
            placeholder={t("dialog.askForm.custom")}
            aria-label={t("dialog.askForm.custom")}
            onChange={(event) => {
              const value = event.target.value;
              setCustom((current) => ({ ...current, [question.id]: value }));
              if (value.trim()) {
                // 自定义答案与选项互斥：避免勾了选项、回包却只有文本。
                setAnswers((current) => {
                  if (current[question.id] === undefined) return current;
                  const next = { ...current };
                  delete next[question.id];
                  return next;
                });
              }
            }}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div
      className={styles.dialogCard}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`ask-title-${request.id}`}
      onKeyDown={(event) => {
        // 输入法合成中的 Esc 属于候选上屏，不能当取消。
        if (isImeComposing(event)) return;
        if (event.key !== "Escape") return;
        event.preventDefault();
        cancel();
      }}
    >
      <div className={styles.dialogHeader}>
        <span id={`ask-title-${request.id}`}>{t("dialog.askForm.heading")}</span>
        {pending > 0 ? <span>{t("dialog.pending", { count: pending })}</span> : null}
        {wizard ? (
          <span>
            {summary ? t("dialog.askForm.summary") : t("dialog.askForm.step", { current: step + 1, total })}
          </span>
        ) : null}
      </div>

      <div className={styles.dialogBody}>
        {summary ? (
          <div className={styles.dialogQuestion}>
            {questions.map((question) => {
              const value = valueOf(question.id);
              return (
                <div key={question.id} className={styles.dialogMessage}>
                  <DialogTitle title={question.question} />
                  <div>
                    {value === undefined
                      ? t("dialog.askForm.unanswered")
                      : Array.isArray(value)
                        ? value.join(" · ")
                        : value}
                  </div>
                </div>
              );
            })}
          </div>
        ) : wizard ? (
          current ? renderQuestion(current) : null
        ) : (
          questions.map((question) => renderQuestion(question))
        )}
      </div>

      <div className={styles.dialogRow}>
        <button type="button" className={styles.button} onClick={cancel}>
          {t("dialog.select.cancel")}
        </button>
        {wizard && step > 0 ? (
          <button type="button" className={styles.button} onClick={() => setStep((value) => value - 1)}>
            {t("dialog.askForm.back")}
          </button>
        ) : null}
        {wizard && !summary ? (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={() => setStep((value) => value + 1)}
          >
            {step === total - 1 ? t("dialog.askForm.review") : t("dialog.askForm.next")}
          </button>
        ) : (
          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={submit}>
            {t("dialog.input.submit")}
          </button>
        )}
      </div>
    </div>
  );
}

function DialogCard({ request, pending }: { request: DialogRequest; pending: number }): ReactNode {
  const t = useT();
  const [text, setText] = useState("");
  const [selected, setSelected] = useState(0);
  const [emptyConfirm, setEmptyConfirm] = useState(false);
  // 多选：存 1-based 序号（与扩展的 "1,3" 编号一致）。
  const [checked, setChecked] = useState<number[]>([]);

  const toggleCheck = (number: number): void => {
    setChecked((current) =>
      current.includes(number) ? current.filter((value) => value !== number) : [...current, number],
    );
  };

  const respond = (response: DialogResponse): void => {
    postToHost({ kind: "dialog/respond", id: request.id, response });
  };
  const cancel = (): void => postToHost({ kind: "dialog/dismiss", id: request.id });

  const onCardKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (isImeComposing(event)) return;
    // Esc 在整个卡片内都生效；方向键允许在选项按钮上直接切换（T244），
    // Enter 仍交给选项按钮原生 click，避免重复回包。
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    const onOption = (event.target as HTMLElement).closest?.("[data-dialog-option]") !== null;
    if (event.target !== event.currentTarget && !onOption) return;
    if (request.method !== "select" || request.options.length === 0) return;
    /** 更新选中项；焦点在选项按钮上时同步 DOM 焦点（roving focus，T244）。 */
    const move = (delta: number): void => {
      const count = request.options.length;
      const next = (selected + delta + count) % count;
      setSelected(next);
      if (onOption) {
        event.currentTarget.querySelector<HTMLElement>(`[data-dialog-option="${next}"]`)?.focus();
      }
    };
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Enter") {
      if (onOption) return;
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

      <div className={styles.dialogBody}>
        <DialogTitle
          id={`dialog-title-${request.id}`}
          title={
            request.method === "select" && request.proposal
              ? `${t("approval.title")} · ${request.proposal.toolName}`
              : request.title
          }
        />

      {request.method === "select" && request.proposal ? (
        <div className={styles.dialogMessage}>
          <div>{t("approval.files", { count: request.proposal.files.length })}</div>
          <ul className={styles.proposalFiles}>
            {request.proposal.files.map((file) => (
              <li key={file.path} className={styles.proposalFile}>
                <code>{file.path}</code>
                {file.truncated ? (
                  <span className={styles.dialogHeader}>{t("approval.truncated")}</span>
                ) : (
                  <span>
                    <span className={styles.add}>+{file.additions}</span>{" "}
                    <span className={styles.del}>−{file.deletions}</span>
                    {file.approximate ? " ≈" : ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {request.proposal.command !== null ? (
            <pre className={styles.toolRaw}>
              {t("approval.command")}: {request.proposal.command}
            </pre>
          ) : null}
          {request.proposal.argsPreview ? (
            <pre className={styles.toolRaw}>{request.proposal.argsPreview}</pre>
          ) : null}
          {request.proposal.reason ? (
            <div className={styles.statusWarn}>
              {t("approval.reason")}: {request.proposal.reason}
            </div>
          ) : null}
          {/* 只有文件提案才有 diff；MCP / 未知工具的提案只展示参数摘要。 */}
          {request.proposal.files.length > 0 ? (
            <button
              type="button"
              className={styles.bannerLink}
              onClick={() => postToHost({ kind: "dialog/open-diff", id: request.id })}
            >
              {t("approval.reviewDiff")}
            </button>
          ) : null}
        </div>
      ) : null}

      {request.method === "confirm" && request.message ? (
        <div className={styles.dialogMessage}>{request.message}</div>
      ) : null}

      {request.method === "multiSelect" ? (
        <div className={styles.dialogCheckboxes} role="group" aria-labelledby={`dialog-title-${request.id}`}>
          {request.options.map((option, index) => {
            const number = index + 1;
            return (
              <label key={`${number}-${option.label}`} className={styles.dialogCheckbox}>
                <input
                  type="checkbox"
                  checked={checked.includes(number)}
                  onChange={() => toggleCheck(number)}
                />
                <span className={styles.dialogCheckboxText}>
                  <span>{option.label}</span>
                  {option.description ? (
                    <span className={styles.dialogCheckboxDesc}>{option.description}</span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      ) : null}

      {request.method === "multiSelect" ? (
        <>
          <input
            className={styles.dialogInput}
            value={text}
            placeholder={t("dialog.multiSelect.custom")}
            aria-label={t("dialog.multiSelect.custom")}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Escape") {
                // 卡片根也监听 Esc，输入框处理完必须阻止冒泡，避免回包两次（R2-11）。
                event.stopPropagation();
                cancel();
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                respond({ value: serializeMultiSelect(checked, text) });
              }
            }}
          />
          <div className={styles.dialogMessage}>
            {request.instructions ?? t("dialog.multiSelect.hint")}
          </div>
        </>
      ) : null}

      {request.method === "select" ? (
        <div className={styles.dialogOptions}>
          {request.options.map((option, index) => (
            <button
              key={`${option}-${index}`}
              type="button"
              data-dialog-option={index}
              className={`${styles.dialogOption} ${index === selected ? styles.selected : ""}`}
              onClick={() => respond({ value: option })}
              onMouseEnter={() => setSelected(index)}
            >
              {request.proposal ? optionLabel(option, t) : option}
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
            if (isImeComposing(event)) return;
            if (event.key === "Escape") {
              // 卡片根节点也监听 Esc；输入框处理完必须阻止冒泡，否则回包两次（R2-11）。
              event.stopPropagation();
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

      {request.method === "editor" ? <div className={styles.dialogMessage}>{t("dialog.editor.hint")}</div> : null}

      {emptyConfirm ? <div className={styles.dialogMessage}>{t("dialog.input.emptyConfirm")}</div> : null}
      </div>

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

        {request.method === "select" && !request.proposal ? (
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

        {request.method === "multiSelect" ? (
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={() => respond({ value: serializeMultiSelect(checked, text) })}
          >
            {t("dialog.input.submit")}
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
            onClick={() => postToHost({ kind: "dialog/open-editor", id: request.id })}
          >
            {t("dialog.editor.open")}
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
  const configuredHeight = useAppStore((store) => store.state.settings.drawerHeight);
  const [height, setHeight] = useState(configuredHeight);
  const heightRef = useRef(height);
  heightRef.current = height;
  const lastPostedRef = useRef(configuredHeight);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  // 宿主设置变化（设置面板/其它窗口）同步过来（T180）。
  useEffect(() => {
    if (dragRef.current) return;
    setHeight(configuredHeight);
  }, [configuredHeight]);

  const respond = (response: DialogResponse): void => {
    postToHost({ kind: "dialog/respond", id: request.id, response });
  };
  const cancel = (): void => postToHost({ kind: "dialog/dismiss", id: request.id });

  const commitHeight = (): void => {
    const next = Math.round(heightRef.current);
    if (next !== lastPostedRef.current) {
      lastPostedRef.current = next;
      postToHost({ kind: "dialog/drawer-height", height: next });
    }
  };

  // 拖拽期间监听 window：指针移出手柄区域后仍能继续调整。
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = ((drag.startY - event.clientY) / window.innerHeight) * 100;
      setHeight(Math.min(80, Math.max(30, drag.startHeight + delta)));
    };
    const onUp = (): void => {
      if (!dragRef.current) return;
      dragRef.current = null;
      // 拖拽结束后落盘一次（T180）。
      commitHeight();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (isImeComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    // 焦点在选项按钮上时，Enter 由原生 click 处理；抽屉不能再抢一次（R2-11）；
    // 方向键在选项按钮上仍可直接切换选中项（T244）。
    const onOption = (event.target as HTMLElement).closest?.("[data-dialog-option]") !== null;
    if (event.target !== event.currentTarget && !onOption) return;
    if (request.options.length === 0) return;
    const move = (delta: number): void => {
      const count = request.options.length;
      const next = (selected + delta + count) % count;
      setSelected(next);
      if (onOption) {
        event.currentTarget.querySelector<HTMLElement>(`[data-dialog-option="${next}"]`)?.focus();
      }
    };
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
      return;
    }
    if (event.key === "Enter") {
      if (onOption) return;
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
        aria-label={t("dialog.resize")}
        tabIndex={0}
        onPointerDown={(event) => {
          dragRef.current = { startY: event.clientY, startHeight: height };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setHeight((value) => Math.min(80, value + (event.shiftKey ? 32 : 8)));
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setHeight((value) => Math.max(30, value - (event.shiftKey ? 32 : 8)));
          }
        }}
        // 键盘调整在松开按键或失焦时落盘（决策 B，T244）。
        onKeyUp={commitHeight}
        onBlur={commitHeight}
      />

      <div className={styles.drawerHeader}>
        <DialogTitle id={`drawer-title-${request.id}`} title={request.title} />
        {pending > 0 ? <span>{t("dialog.pending", { count: pending })}</span> : null}
      </div>

      <div className={styles.drawerBody} role="listbox">
        {request.options.map((option, index) => (
          <button
            key={`${option}-${index}`}
            type="button"
            role="option"
            data-dialog-option={index}
            aria-selected={index === selected}
            className={cx(styles.drawerOption, index === selected ? styles.selected : "")}
            onMouseEnter={() => setSelected(index)}
            onClick={() => respond({ value: option })}
          >
            {request.proposal ? optionLabel(option, t) : option}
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
