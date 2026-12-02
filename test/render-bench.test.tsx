// @vitest-environment jsdom
/**
 * 长列表渲染基准（手动运行）：`npm run bench:render`。
 *
 * 默认跳过，避免拖慢四道门；测的是 React 渲染/补丁范围，不是真实 GPU 帧率。
 * 2000 条滚动帧率仍需在 VS Code DevTools Performance 里实测。
 */
import { act, cleanup, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MessageNode } from "../src/shared/protocol";
import { Transcript } from "../src/webview/surfaces/Transcript";
import { useAppStore } from "../src/webview/state/store";

const COUNT = 2000;
const UPSERTS = 20;

function assistant(index: number, text = `内容 ${index} `.repeat(20)): MessageNode {
  return {
    kind: "assistant",
    id: `a-${index}`,
    blocks: [{ kind: "text", text, done: true }],
    streaming: false,
    ts: index,
  };
}

describe.skipIf(process.env.PI_BRIDGE_RENDER_BENCH !== "1")("长列表渲染基准", () => {
  it("2000 条初始渲染与连续 upsert", () => {
    const nodes = Array.from({ length: COUNT }, (_, index) => assistant(index));
    useAppStore.setState({ messages: nodes, transcriptRev: 0 });

    const started = performance.now();
    render(<Transcript />);
    const initial = performance.now() - started;

    let total = 0;
    for (let index = 0; index < UPSERTS; index += 1) {
      const node = assistant(COUNT - 1, `更新 ${index} `.repeat(20));
      const patchStarted = performance.now();
      act(() => {
        useAppStore.getState().applyOps([{ kind: "upsert", index: COUNT - 1, node }], index + 1);
      });
      total += performance.now() - patchStarted;
    }

    console.warn(
      `[render-bench] ${COUNT} 条：初始 ${initial.toFixed(1)}ms，` +
        `upsert 平均 ${(total / UPSERTS).toFixed(2)}ms（${UPSERTS} 次）`,
    );
    expect(useAppStore.getState().messages).toHaveLength(COUNT);
    cleanup();
  });
});
