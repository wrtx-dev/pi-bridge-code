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
  /** 最近一次 patch 序号，用于丢弃乱序消息（防御性，宿主是单线程顺序发送）。 */
  revision: number;
  setState: (state: ChatState) => void;
  applyOps: (ops: TranscriptOp[]) => void;
  setComposerText: (text: string) => void;
  addPill: (pill: ComposerPill) => void;
  removePill: (id: string) => void;
  clearPills: () => void;
  setCompletion: (requestId: string, items: CompletionItem[]) => void;
  toggleStatus: () => void;
}

/** 空态用 en 占位，宿主第一帧就会覆盖成真实语言。 */
const initialState: ChatState = createInitialChatState("en");

export const useAppStore = create<AppStore>()((set, get) => ({
  state: initialState,
  messages: [],
  composerText: "",
  pills: [],
  completion: null,
  statusOpen: false,
  revision: 0,

  setState: (state) => set({ state }),

  applyOps: (ops) => {
    if (ops.length === 0) return;
    let messages = get().messages;
    let changed = false;

    for (const op of ops) {
      if (op.kind === "reset") {
        messages = [...op.nodes];
        changed = true;
        continue;
      }
      // upsert：同下标替换，越界视为追加（宿主只会按顺序发）。
      if (op.index === messages.length) {
        messages = [...messages, op.node];
        changed = true;
      } else if (op.index < messages.length) {
        const next = [...messages];
        next[op.index] = op.node;
        messages = next;
        changed = true;
      }
    }

    if (changed) set({ messages, revision: get().revision + 1 });
  },

  setComposerText: (text) => set({ composerText: text }),

  addPill: (pill) => set({ pills: [...get().pills, pill] }),

  removePill: (id) => set({ pills: get().pills.filter((pill) => pill.id !== id) }),

  clearPills: () => set({ pills: [] }),

  setCompletion: (requestId, items) => set({ completion: { requestId, items } }),

  toggleStatus: () => set({ statusOpen: !get().statusOpen }),
}));
