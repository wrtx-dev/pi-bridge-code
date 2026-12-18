/**
 * 输入区：上下文 pill、`@` / `/` 补全、图片粘贴、运行中 steer / follow-up。
 *
 * 输入框只发意图（`prompt` 消息）与原始 pill；最终 `prompt.message` 的组装在宿主，
 * 因为选区拼装、图片上限与 `@` 原样保留属于协议层职责（docs/architecture.md §6）。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { CompletionItem, MessageNode, PromptMode, ThinkingLevel } from "../../shared/protocol";
import { blocksIdleCommand } from "../../shared/host-commands";
import { GOAL_MARKER } from "../../shared/constants";
import { isAllowedImageMime } from "../../shared/image";
import { postToHost } from "../bridge";
import { isImeComposing } from "../ime";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import { WorkingIndicator } from "./WorkingIndicator";
import styles from "../styles/app.module.css";

const MAX_TEXTAREA_HEIGHT_PX = 160;
/** 输入历史保留条数（本会话，D24）。 */
const MAX_HISTORY = 100;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const COMPLETION_DEBOUNCE_MS = 120;

interface Trigger {
  kind: "file" | "command";
  query: string;
  start: number;
  end: number;
}

/**
 * 计算当前光标处的补全触发。
 *
 * `@`：允许出现在行首或空白之后，`@` 后到光标之间不能有空白；
 * `/`：只在整个输入是单个 `/token` 时触发，避免把正文里的斜杠当命令。
 */
export function detectTrigger(value: string, caret: number): Trigger | null {
  const before = value.slice(0, caret);
  const mention = /(^|[\s(])@([^\s@]*)$/.exec(before);
  if (mention) {
    const query = mention[2] ?? "";
    return { kind: "file", query, start: caret - query.length - 1, end: caret };
  }
  const slash = /^\/([^\s]*)$/.exec(before);
  if (slash) return { kind: "command", query: slash[1] ?? "", start: 0, end: caret };
  return null;
}

/**
 * 从消息树提取用户输入历史（D24）：去空白、连续去重、最多 MAX_HISTORY 条。
 *
 * 导出给单测；Composer 只在 store 的 `historyVersion` 变化时重新派生（T221）。
 */
export function historyFromMessages(messages: readonly MessageNode[]): string[] {
  const texts: string[] = [];
  for (const node of messages) {
    if (node.kind !== "user") continue;
    // 目标脚手架（kickoff/续跑）不是用户输入：不混进 ↑↓ 历史（T219）。
    if (node.text.trim().startsWith(GOAL_MARKER)) continue;
    const text = node.text.trim();
    if (!text) continue;
    // 连续重复（用户连按两次"继续"）只留一条，和 shell 历史一致。
    if (texts[texts.length - 1] === text) continue;
    texts.push(text);
  }
  return texts.slice(-MAX_HISTORY);
}

/** 人读的文件大小。 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function Composer(): ReactNode {
  const state = useAppStore((store) => store.state);
  const value = useAppStore((store) => store.composerText);
  const setValue = useAppStore((store) => store.setComposerText);
  const pills = useAppStore((store) => store.pills);
  const addPill = useAppStore((store) => store.addPill);
  const removePill = useAppStore((store) => store.removePill);
  const clearPills = useAppStore((store) => store.clearPills);
  const completion = useAppStore((store) => store.completion);
  const pendingHostText = useAppStore((store) => store.pendingHostText);
  const composerSource = useAppStore((store) => store.composerSource);
  const resolveHostText = useAppStore((store) => store.resolveHostText);
  const t = useT();
  const model = state.model;

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const requestIdRef = useRef(0);
  // 每次挂载的唯一前缀：webview 重建后计数器从 0 重新发号，旧宿主的迟到回包不能误认领（T155）。
  const requestPrefixRef = useRef(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const pendingRequestRef = useRef<string | null>(null);
  /** 本地最近一次的输入框内容：用于区分外部写入（宿主 append/text/扩展）与用户输入（T220）。 */
  const localValueRef = useRef(value);
  /** 图片读取的代数：发送/清空/卸载后旧的 FileReader 结果必须丢弃。 */
  const imageGenRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [items, setItems] = useState<CompletionItem[]>([]);
  const [selected, setSelected] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);
  // 历史浏览：null = 不在浏览；否则是 history 数组的下标（0 = 最早）。
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  /** 进入历史浏览前的草稿，翻回最新一条之后再按 ↓ 要还原它。 */
  const draftRef = useRef("");
  // 只订阅用户历史版本：流式 delta 不改它，不重渲染也不重扫全量消息（T156/T221）。
  const historyVersion = useAppStore((store) => store.historyVersion);
  const history = useMemo(() => {
    void historyVersion; // 版本号触发重算（T221）
    return historyFromMessages(useAppStore.getState().messages);
  }, [historyVersion]);

  // 换会话（消息整份替换）时退出历史浏览，避免下标指向另一段会话。
  const sessionId = useAppStore((store) => store.state.identity.sessionId);
  useEffect(() => {
    setHistoryIndex(null);
  }, [sessionId]);

  // 门禁口径（“会不会拒”）只留一份（`shared/host-commands.ts`）：`aborted` 是一轮已结束，不算运行中。
  // 展示口径在 `WorkingIndicator`：`waiting-user` 不能说成“运行中”，所以提示文案只看 `run === "running"`。
  const running = blocksIdleCommand(state.run);
  const showsRunningHint = state.run === "running";
  const showsWaitingHint = state.run === "waiting-user";
  // 运行中与等待输入用的是同一套键位（Enter=steer、修饰键=followUp），只差前缀文案。
  const hintKeys = {
    primaryKey: state.settings.sendKey === "mod+enter" ? "⌘/Ctrl+Enter" : "Enter",
    mode: t(state.settings.streamingDefault === "steer" ? "composer.mode.steer" : "composer.mode.followUp"),
    altKey:
      state.settings.sendKey === "mod+enter" || state.settings.queueModifier === "alt"
        ? "⌥/Alt+Enter"
        : "⌘/Ctrl+Enter",
    altMode: t(state.settings.streamingDefault === "steer" ? "composer.mode.followUp" : "composer.mode.steer"),
  };
  const bashMode = value.trimStart().startsWith("!");
  const disabled = state.connection === "missing" || state.connection === "crashed";
  const popupOpen = trigger !== null && items.length > 0;

  // 自动增高：最多 8 行左右，再高就内部滚动。
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
  }, [value]);

  // 补全结果按 requestId 认领，避免上一轮结果覆盖当前候选（认领后作废，不能重复认领）。
  useEffect(() => {
    if (!completion || completion.requestId !== pendingRequestRef.current) return;
    pendingRequestRef.current = null;
    setItems(completion.items);
    setSelected(0);
  }, [completion]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = null;
    };
  }, []);

  /** 关掉补全：清定时器、作废在飞请求认领并收起弹层（T155）。 */
  const closeCompletion = useCallback((): void => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    pendingRequestRef.current = null;
    setTrigger(null);
    setItems([]);
  }, []);

  // 外部改输入框（Add to Pi Bridge / 扩展写入）：旧的 trigger 范围/候选已失效，直接清补全（T220）。
  useEffect(() => {
    if (value === localValueRef.current) return;
    localValueRef.current = value;
    // 外部写入覆盖输入框：草稿基准也同步，避免退出历史时回到旧草稿（T220）。
    draftRef.current = value;
    closeCompletion();
    setHistoryIndex(null);
  }, [value, closeCompletion]);

  /** 本地改输入框：先记下值，避免被误判为外部写入（T220）。 */
  const setLocalValue = useCallback(
    (next: string): void => {
      localValueRef.current = next;
      setValue(next);
    },
    [setValue],
  );

  /** 清空输入框并收起补全（Esc 空闲时用，T155）。 */
  const clearInput = useCallback((): void => {
    closeCompletion();
    setLocalValue("");
  }, [closeCompletion, setLocalValue]);

  /** 发送（或运行中 steer / followUp）；空消息直接忽略。 */
  const send = useCallback(
    (mode: PromptMode): void => {
      const text = value.trim();
      if (state.connection !== "ready") return;
      if (!text && pills.length === 0) return;
      // 发送后，还在读的图片不能落进下一次输入。
      imageGenRef.current += 1;
      postToHost({ kind: "prompt", text, pills, mode });
      setLocalValue("");
      clearPills();
      closeCompletion();
      setImageError(null);
      setHistoryIndex(null);
      draftRef.current = "";
    },
    [clearPills, closeCompletion, pills, setLocalValue, state.connection, value],
  );

  /** 把选中的候选项插入输入框，并把光标放到插入内容之后。 */
  const insertItem = useCallback(
    (item: CompletionItem): void => {
      if (!trigger) return;
      const inserted = trigger.kind === "file" ? `@${item.insertText}` : item.insertText;
      const next = value.slice(0, trigger.start) + inserted + value.slice(trigger.end);
      setLocalValue(next);
      const caret = trigger.start + inserted.length;
      closeCompletion();
      requestAnimationFrame(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.focus();
        element.setSelectionRange(caret, caret);
      });
    },
    [closeCompletion, setLocalValue, trigger, value],
  );

  const onChange = (next: string, caret: number): void => {
    // 一旦动手改文本就不再是"在看历史"，但保留已填的文本。
    if (historyIndex !== null) setHistoryIndex(null);
    setLocalValue(next);
    const detected = detectTrigger(next, caret);
    setTrigger(detected);
    setSelected(0);
    // 新查询到达前先清空旧候选：否则 Enter 可能插入上一条查询的结果。
    setItems([]);
    // 查询已变：无条件取消防抖并作废在飞请求的认领（回包按 requestId 校验，旧结果不会插入新查询，T155）。
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    pendingRequestRef.current = null;
    if (!detected) return;
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const requestId = `c${requestPrefixRef.current}-${++requestIdRef.current}`;
      pendingRequestRef.current = requestId;
      postToHost({
        kind: "completion/request",
        requestId,
        completionKind: detected.kind,
        query: detected.query,
      });
    }, COMPLETION_DEBOUNCE_MS);
  };

  /**
   * 把历史里的某条填进输入框，并把光标放到末尾。
   *
   * @param index 历史下标；`null` 表示退出浏览并恢复草稿
   */
  const applyHistory = useCallback(
    (index: number | null): void => {
      const next = index === null ? draftRef.current : history[index];
      if (next === undefined) return;
      setHistoryIndex(index);
      setLocalValue(next);
      // 历史文本里的 `@` / `/` 不该沿用上一轮补全候选。
      closeCompletion();
      requestAnimationFrame(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
      });
    },
    [closeCompletion, history, setLocalValue],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // 输入法合成中：Enter/↑↓/Esc 属于候选上屏与选词，业务逻辑让路（T137）。
    if (isImeComposing(event)) return;
    if (popupOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => (index + 1) % items.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => (index - 1 + items.length) % items.length);
        return;
      }
      if (event.key === "Tab" || event.key === "Enter") {
        event.preventDefault();
        const item = items[selected];
        if (item) insertItem(item);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCompletion();
        return;
      }
    }

    // 历史浏览中：↑↓ 翻历史，Esc 退出并还原草稿（不触发中止，§4.1）。
    if (historyIndex !== null) {
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (historyIndex > 0) applyHistory(historyIndex - 1);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        applyHistory(historyIndex < history.length - 1 ? historyIndex + 1 : null);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        applyHistory(null);
        return;
      }
    }

    // 光标在开头且没有选中、补全未打开：↑ 进入历史（有草稿时先记下来）。
    if (event.key === "ArrowUp" && !popupOpen && history.length > 0) {
      const element = event.currentTarget;
      if (element.selectionStart === 0 && element.selectionEnd === 0) {
        event.preventDefault();
        draftRef.current = value;
        applyHistory(history.length - 1);
        return;
      }
    }

    if (event.key === "Escape") {
      if (running) {
        // 宿主会先 clear_queue 把队列文本还回输入框，再 abort（docs/rpc-adapter.md §3.1）。
        postToHost({ kind: "abort" });
      } else if (value.length > 0) {
        clearInput();
      }
      return;
    }

    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    const modSend = state.settings.sendKey === "mod+enter";
    const withMod = event.metaKey || event.ctrlKey;

    if (!running) {
      // mod+enter 模式下 Enter 换行，⌘/Ctrl+Enter 才发送；默认模式相反。
      if (modSend !== withMod) return;
      event.preventDefault();
      send("send");
      return;
    }

    // 运行中：两个键位并存——「发送键」走默认动作，「另一个修饰键」走相反动作（T29）。
    // 发送键已经是 ⌘/Ctrl+Enter 时 mod 被占用，排队固定用 Alt。
    const queueModifier = modSend ? "alt" : state.settings.queueModifier;
    const alternate = queueModifier === "alt" ? event.altKey : withMod && !modSend;
    const isDefaultKey = modSend ? withMod : !withMod;
    if (!alternate && !isDefaultKey) return;
    event.preventDefault();

    const preferred = state.settings.streamingDefault;
    const mode: PromptMode = alternate ? (preferred === "steer" ? "followUp" : "steer") : preferred;
    send(mode);
  };

  /** 读图片文件并加为 pill；MIME 白名单、数量与体积上限都在这里拦。 */
  const addImages = async (files: readonly File[]): Promise<void> => {
    // 先清旧错误，再报本次的问题：否则下方的 unsupported 提示会被立刻清掉（T150 复审）。
    setImageError(null);
    const candidates = files.filter((file) => file.type.startsWith("image/"));
    if (candidates.length === 0) return;
    // 与宿主共用同一份 MIME 白名单，添加时就提示而不是发送时静默丢弃（T150）。
    const unsupported = candidates.filter((file) => !isAllowedImageMime(file.type));
    const images = candidates.filter((file) => isAllowedImageMime(file.type));
    if (unsupported.length > 0) {
      setImageError(t("composer.imageUnsupported", { name: unsupported[0]?.name || "image" }));
    }
    if (images.length === 0) return;
    // 不递增 imageGenRef：连续两次粘贴/拖入不得作废前一批读取（发送时作废旧批次，T242）。
    const gen = imageGenRef.current;

    const max = state.settings.maxPromptImages;
    // 用实时 store 计数：连续两次粘贴时渲染闭包里的 pills 是旧的（T182）。
    let remaining = Math.max(
      0,
      max - useAppStore.getState().pills.filter((pill) => pill.kind === "image").length,
    );

    for (const file of images) {
      if (remaining <= 0) {
        if (gen === imageGenRef.current) setImageError(t("composer.imageLimit", { count: max }));
        break;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        if (gen === imageGenRef.current) {
          setImageError(t("composer.imageTooLarge", { name: file.name || "image" }));
        }
        continue;
      }
      let dataUrl: string;
      try {
        dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
      } catch {
        if (gen === imageGenRef.current) {
          // 读文件失败只提示，不冒未处理的 Promise rejection。
          setImageError(t("composer.imageReadFailed", { name: file.name || "image" }));
        }
        continue;
      }
      if (gen !== imageGenRef.current) return;
      // 并发批次在 await 期间可能已各自加过图：addPill 前按实时 store 重算剩余名额（T242）。
      remaining = Math.max(
        0,
        max - useAppStore.getState().pills.filter((pill) => pill.kind === "image").length,
      );
      if (remaining <= 0) {
        if (gen === imageGenRef.current) setImageError(t("composer.imageLimit", { count: max }));
        break;
      }
      const comma = dataUrl.indexOf(",");
      if (comma < 0) continue;
      addPill({
        id: `image-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        kind: "image",
        mimeType: file.type,
        data: dataUrl.slice(comma + 1),
        name: file.name || "pasted image",
        bytes: file.size,
      });
      remaining -= 1;
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.files);
    if (!files.some((file) => file.type.startsWith("image/"))) return;
    event.preventDefault();
    void addImages(files);
  };

  const onDrop = (event: DragEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.dataTransfer.files);
    if (!files.some((file) => file.type.startsWith("image/"))) return;
    event.preventDefault();
    void addImages(files);
  };

  const disabledHint =
    state.connection === "missing"
      ? t("composer.disabled.missing")
      : state.connection === "crashed"
        ? t("composer.disabled.crashed")
        : state.connection === "starting"
          ? t("composer.disabled.connecting")
          : showsRunningHint
            ? t("composer.runningHint", hintKeys)
            : showsWaitingHint
              // 审批/对话框阻塞中：键位仍然是 steer/followUp，但不能说成“运行中”。
              ? t("composer.waitingHint", hintKeys)
              : state.settings.sendKey === "mod+enter"
                ? t("composer.enabledHintMod")
                : t("composer.enabledHint");

  return (
    <div className={styles.composer}>
      {pendingHostText !== null ? (
        <div className={styles.dialogCard} role="group" aria-label={t("composer.hostText.title")}>
          <div className={styles.dialogMessage}>{t("composer.hostText.title")}</div>
          <div className={styles.dialogRow}>
            <button type="button" className={styles.button} onClick={() => resolveHostText("cancel")}>
              {t("dialog.select.cancel")}
            </button>
            <button type="button" className={styles.button} onClick={() => resolveHostText("append")}>
              {t("composer.hostText.append")}
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              onClick={() => resolveHostText("overwrite")}
            >
              {t("composer.hostText.overwrite")}
            </button>
          </div>
        </div>
      ) : null}

      <div className={styles.composerHint} title={disabledHint}>
        <WorkingIndicator />
        <span className={styles.composerHintText}>
          {historyIndex === null
            ? disabledHint
            : t("composer.history", { index: historyIndex + 1, total: history.length })}
        </span>
      </div>

      <div className={styles.composerBox}>
        <div className={styles.composerTopRow}>
          <button
            type="button"
            className={styles.composerIconButton}
            title={t("composer.attach")}
            aria-label={t("composer.attach")}
            onClick={() => postToHost({ kind: "composer/attach" })}
          >
            +
          </button>

          {bashMode ? <span className={styles.chip}>{t("composer.bashMode")}</span> : null}

          {pills.map((pill) => (
              <span
                key={pill.id}
                className={styles.pill}
                title={
                  pill.kind === "selection"
                    ? `${pill.path}:${pill.startLine}-${pill.endLine}`
                    : `${pill.name} · ${formatBytes(pill.bytes)}`
                }
              >
                <span className={styles.pillText}>
                  {pill.kind === "selection" ? `⧉ ${pill.label}` : `🖼 ${pill.name} · ${formatBytes(pill.bytes)}`}
                </span>
                <button
                  type="button"
                  className={styles.pillRemove}
                  aria-label={t("composer.removePill")}
                  onClick={() => removePill(pill.id)}
                >
                  ×
                </button>
              </span>
          ))}
        </div>

        {composerSource === "extension" ? (
          <div className={styles.composerSource}>{t("composer.fromExtension")}</div>
        ) : null}

        {popupOpen ? (
          <div className={styles.completion} role="listbox">
            {items.map((item, index) => (
              <button
                key={`${item.label}-${index}`}
                type="button"
                role="option"
                aria-selected={index === selected}
                className={cx(styles.completionItem, index === selected ? styles.selected : "")}
                onMouseEnter={() => setSelected(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insertItem(item);
                }}
              >
                <span className={styles.completionLabel}>{item.label}</span>
                {item.detail ? <span className={styles.completionDetail}>{item.detail}</span> : null}
              </button>
            ))}
          </div>
        ) : null}

        {imageError ? <div className={styles.imageError}>{imageError}</div> : null}

        <textarea
          ref={textareaRef}
          className={styles.composerTextarea}
          value={value}
          placeholder={t("composer.placeholder")}
          disabled={disabled}
          rows={2}
          onChange={(event) => onChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onDrop={onDrop}
          onDragOver={(event) => event.preventDefault()}
          aria-label={t("composer.placeholder")}
        />

        <div className={styles.composerToolbar}>
          {state.models.length > 0 ? (
            <select
              className={`${styles.select} ${styles.composerModel}`}
              aria-label={t("drawer.model")}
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
              className={`${styles.select} ${styles.composerThinking}`}
              aria-label={t("drawer.thinking")}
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
                  {level}
                </option>
              ))}
            </select>
          ) : state.thinking.current ? (
            <span className={styles.chip}>{t("header.thinking", { level: state.thinking.current })}</span>
          ) : null}

          <span className={styles.composerSpacer} />

          {running ? (
            <button
              type="button"
              className={styles.composerSend}
              title={t("composer.stop")}
              aria-label={t("composer.stop")}
              onClick={() => postToHost({ kind: "abort" })}
            >
              ■
            </button>
          ) : (
            <button
              type="button"
              className={styles.composerSend}
              title={t("composer.send")}
              aria-label={t("composer.send")}
              disabled={state.connection !== "ready" || (value.trim().length === 0 && pills.length === 0)}
              onClick={() => send("send")}
            >
              ➤
            </button>
          )}
        </div>
      </div>

    </div>
  );
}
