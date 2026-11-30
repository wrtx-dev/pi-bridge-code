/**
 * webview 渲染副本。业务状态在 extension host，这里只做缓存：
 * 收到 `state` 覆盖元状态，收到 `transcript` 按 seq 应用补丁。
 */
import { create } from "zustand";
import type { ChatState, MessageNode, TranscriptOp } from "../../shared/protocol";
import { createInitialChatState } from "../../shared/protocol";

interface AppStore {
  state: ChatState;
  messages: MessageNode[];
  composerText: string;
  /** 最近一次 patch 序号，用于丢弃乱序消息（防御性，宿主是单线程顺序发送）。 */
  revision: number;
  setState: (state: ChatState) => void;
  applyOps: (ops: TranscriptOp[]) => void;
  setComposerText: (text: string) => void;
  appendComposerText: (text: string) => void;
}

/** 空态用 en 占位，宿主第一帧就会覆盖成真实语言。 */
const initialState: ChatState = createInitialChatState("en");

export const useAppStore = create<AppStore>()((set, get) => ({
  state: initialState,
  messages: [],
  composerText: "",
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

  appendComposerText: (text) => {
    const current = get().composerText;
    const merged = current.trim().length === 0 ? text : `${current.trimEnd()}\n\n${text}`;
    set({ composerText: merged });
  },
}));
