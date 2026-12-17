/**
 * webview → 宿主消息白名单的守卫。
 *
 * 宿主在 `sidebar.ts` 里对每条消息做形状校验，未列出的种类会被**静默丢弃**
 * （只在 OutputChannel 留一行）。这已经让「自动批复快捷开关」「图片缩略图」
 * 「审批后回看 diff」三个功能在真实环境里点了没反应。
 *
 * 下面的 `SAMPLES` 用映射类型约束：新增 `WebviewToHost` 种类而不补样例，**编译就失败**。
 */
import { describe, expect, it } from "vitest";
import { parseWebviewMessage } from "../src/extension/views/sidebar";
import type { WebviewToHost } from "../src/shared/protocol";

type ByKind<K extends WebviewToHost["kind"]> = Extract<WebviewToHost, { kind: K }>;

const SAMPLES: { [K in WebviewToHost["kind"]]: ByKind<K> } = {
  "webview/ready": { kind: "webview/ready" },
  "webview/resync": { kind: "webview/resync" },
  prompt: { kind: "prompt", text: "hi", pills: [], mode: "send" },
  abort: { kind: "abort" },
  "completion/request": { kind: "completion/request", requestId: "c1", completionKind: "file", query: "a" },
  "set-model": { kind: "set-model", provider: "p", modelId: "m" },
  "set-thinking": { kind: "set-thinking", level: "high" },
  "approval/mode": { kind: "approval/mode", key: "write", value: "autoApprove" },
  "queue/clear": { kind: "queue/clear" },
  "goal/control": { kind: "goal/control", action: "pause" },
  "agent/action": { kind: "agent/action", action: "resend", toolCallId: "pi-agent-1" },
  "retry/abort": { kind: "retry/abort" },
  "session/open": { kind: "session/open", file: "/tmp/s.jsonl" },
  "composer/attach": { kind: "composer/attach" },
  "link/open": { kind: "link/open", url: "https://example.com" },
  "dialog/respond": { kind: "dialog/respond", id: "d1", response: { value: "Apply" } },
  "dialog/dismiss": { kind: "dialog/dismiss", id: "d1" },
  "dialog/open-editor": { kind: "dialog/open-editor", id: "d1" },
  "dialog/open-diff": { kind: "dialog/open-diff", id: "d1" },
  "dialog/drawer-height": { kind: "dialog/drawer-height", height: 50 },
  "tool/open-diff": { kind: "tool/open-diff", toolCallId: "tc-1" },
  "tool/thumbnail/request": { kind: "tool/thumbnail/request", requestId: "p.png", path: "p.png" },
  action: { kind: "action", action: "revert" },
};

describe("webview 消息白名单", () => {
  it("每种 WebviewToHost 都能被宿主解析（新增种类必须补样例）", () => {
    for (const [kind, sample] of Object.entries(SAMPLES)) {
      expect(parseWebviewMessage(sample), `${kind} 被宿主白名单丢弃`).toEqual(sample);
    }
  });

  it("形状不合法时拒绝，不做猜测", () => {
    expect(parseWebviewMessage({ kind: "auto-approve/set", write: "yes" })).toBeNull();
    expect(parseWebviewMessage({ kind: "tool/open-diff" })).toBeNull();
    expect(parseWebviewMessage({ kind: "tool/thumbnail/request", path: "a.png" })).toBeNull();
    expect(parseWebviewMessage({ kind: "unknown" })).toBeNull();
  });
});
