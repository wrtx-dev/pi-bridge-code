/**
 * webview 渲染副本。业务状态在 extension host，这里只做缓存：
 * 收到 `state` 覆盖元状态，收到 `transcript` 按 seq 应用补丁。
 */
import { create } from "zustand";
import type { ChatState, ComposerPill, CompletionItem, MessageNode, TranscriptOp } from "../../shared/protocol";
import { createInitialChatState } from "../../shared/protocol";

interface AppStore {
  state: ChatState;
  messages: MessageNode[];
  composerText: string;
  /** 输入框里的上下文 pill（选区 / 图片），由宿主或粘贴产生。 */
  pills: ComposerPill[];
  /** 最近一次补全结果；Composer 按 requestId 判断是否是自己发的那次。 */
  completion: { requestId: string; items: CompletionItem[] } | null;
  /** 状态抽屉是否展开。 */
  statusOpen: boolean;
  /** 扩展要写入输入框、但用户已有草稿，等待确认。 */
  pendingHostText: string | null;
  /** 当前输入框内容的来源（扩展写入时打标）。 */
  composerSource: "extension" | null;
  /** 图片缩略图缓存：path → dataUrl（null = 不可用，避免重复请求）。T28 */
  thumbnails: Record<string, string | null>;
  /** 最近一次 patch 序号，用于丢弃乱序消息（防御性，宿主是单线程顺序发送）。 */
  revision: number;
  /** 宿主补丁的 rev；与 store 不一致时 applyOps 返回 false，由 App 请求 resync。 */
  transcriptRev: number;
  /** 工具卡 toolCallId 集合：只随工具节点变化换引用（T221）。 */
  toolCallIds: ReadonlySet<string>;
  /** 用户消息历史版本：只随用户节点变化递增，供 Composer 栅栏式派生历史（T221）。 */
  historyVersion: number;
  setState: (state: ChatState) => void;
  /** @returns false 表示补丁跳号/越界，调用方应请求全量重发。 */
  applyOps: (ops: TranscriptOp[], rev?: number) => boolean;
  setComposerText: (text: string) => void;
  addPill: (pill: ComposerPill) => void;
  removePill: (id: string) => void;
  clearPills: () => void;
  setCompletion: (requestId: string, items: CompletionItem[]) => void;
  /** 缩略图回包落缓存（T28）。 */
  setThumbnail: (path: string, dataUrl: string | null) => void;
  /** 编辑器「Add to Pi Bridge」：追加到输入框，不发送（D25）。 */
  appendComposerText: (text: string) => void;
  toggleStatus: () => void;
  /** 收到 `set_editor_text`：空输入框直接写入，有草稿时进入待确认。 */
  receiveHostText: (text: string) => void;
  /** 处理待确认的扩展写入：覆盖 / 追加 / 取消。 */
  resolveHostText: (choice: "overwrite" | "append" | "cancel") => void;
  /** 插入 `@path `（附件按钮 / 文件引用）。 */
  insertMention: (path: string) => void;
}

/** 空态用 en 占位，宿主第一帧就会覆盖成真实语言。 */
const initialState: ChatState = createInitialChatState("en");

export const useAppStore = create<AppStore>()((set, get) => ({
  state: initialState,
  messages: [],
  composerText: "",
  pills: [],
  completion: null,
  thumbnails: {},
  statusOpen: false,
  pendingHostText: null,
  composerSource: null,
  revision: 0,
  transcriptRev: 0,
  toolCallIds: new Set<string>(),
  historyVersion: 0,

  setState: (state) => set({ state }),

  applyOps: (ops, rev) => {
    const prevRev = get().transcriptRev;
    // 旧报文/测试可能不带 rev：跳过顺序校验（仍应用补丁）；带 rev 时严格校验。
    const validRev = typeof rev === "number" && Number.isFinite(rev);
    // 迟到旧包或同 rev 重复包：无论空/非空/是否 reset，一律直接丢弃（T158/T218），
    // 不能返回 false 触发 App 的整份 resync。
    if (validRev && (rev < prevRev || rev === prevRev)) return true;
    if (ops.length === 0) {
      if (!validRev) return true;
      if (rev !== prevRev + 1) return false;
      set({ transcriptRev: rev });
      return true;
    }
    const reset = ops.some((op) => op.kind === "reset");
    if (!reset && validRev && rev !== prevRev + 1) {
      return false; // 增量补丁必须严格 +1
    }

    let messages = get().messages;
    let changed = false;
    let historyChanged = reset;
    let toolChanged = reset;
    for (const op of ops) {
      if (op.kind === "reset") {
        messages = [...op.nodes];
        changed = true;
        historyChanged = true;
        toolChanged = true;
        continue;
      }
      if (!Number.isInteger(op.index) || op.index < 0 || op.index > messages.length) {
        return false; // 非整数/越界/负下标：宁可重发，不静默丢
      }
      const previous = op.index < messages.length ? messages[op.index] : undefined;
      if (previous?.kind === "user" || op.node.kind === "user") historyChanged = true;
      // 只在工具卡身份真正变化时重建集合（同一工具节点的流式 update 不换引用，T221）。
      const previousToolId = previous?.kind === "tool" ? previous.toolCallId : null;
      const nextToolId = op.node.kind === "tool" ? op.node.toolCallId : null;
      if (previousToolId !== nextToolId) toolChanged = true;
      if (op.index === messages.length) messages = [...messages, op.node];
      else {
        const next = [...messages];
        next[op.index] = op.node;
        messages = next;
      }
      changed = true;
    }

    const nextRev = validRev ? rev : prevRev;
    const patch: Partial<AppStore> = { transcriptRev: nextRev };
    if (changed) {
      patch.messages = messages;
      patch.revision = get().revision + 1;
      if (historyChanged) patch.historyVersion = get().historyVersion + 1;
      if (toolChanged) {
        const ids = new Set<string>();
        for (const node of messages) {
          if (node.kind === "tool") ids.add(node.toolCallId);
        }
        patch.toolCallIds = ids;
      }
    }
    set(patch);
    return true;
  },

  // 用户手动输入会清掉"来自扩展"标记，但不打断待确认的写入。
  setComposerText: (text) => set({ composerText: text, composerSource: null }),

  addPill: (pill) => set({ pills: [...get().pills, pill] }),

  removePill: (id) => set({ pills: get().pills.filter((pill) => pill.id !== id) }),

  clearPills: () => set({ pills: [] }),

  setCompletion: (requestId, items) => set({ completion: { requestId, items } }),
  setThumbnail: (path, dataUrl) => set((store) => ({ thumbnails: { ...store.thumbnails, [path]: dataUrl } })),
  appendComposerText: (text) =>
    set((store) => {
      const current = store.composerText;
      const joined = current.trim().length === 0 ? text : `${current.replace(/\s+$/, "")}\n\n${text}`;
      return { composerText: joined, composerSource: "extension" };
    }),

  toggleStatus: () => set({ statusOpen: !get().statusOpen }),

  receiveHostText: (text) => {
    if (get().composerText.trim().length === 0) {
      set({ composerText: text, composerSource: "extension", pendingHostText: null });
      return;
    }
    set({ pendingHostText: text });
  },

  insertMention: (path) => {
    const current = get().composerText;
    const mention = path.startsWith("@") ? path : `@${path}`;
    const separator = current.length === 0 || /\s$/.test(current) ? "" : " ";
    set({ composerText: `${current}${separator}${mention} `, composerSource: null });
  },

  resolveHostText: (choice) => {
    const pending = get().pendingHostText;
    if (!pending) return;
    if (choice === "cancel") {
      set({ pendingHostText: null });
      return;
    }
    if (choice === "overwrite") {
      set({ composerText: pending, pendingHostText: null, composerSource: "extension" });
      return;
    }
    set({
      composerText: `${get().composerText.trimEnd()}\n\n${pending}`,
      pendingHostText: null,
      composerSource: "extension",
    });
  },
}));
