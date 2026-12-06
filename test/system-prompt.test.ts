/**
 * 系统提示词还原（D31）：按 pi 的语义 replay 所有 system 消息
 * （`content` 追加、`sections` 按名补丁/null 删除、`toolsAdded`/`toolsRemoved` 增删工具）。
 *
 * 参考 pi-ai `getCurrentSystemMessage`；这里用真实形状的数据把语义钉住。
 */
import { describe, expect, it } from "vitest";
import {
  SYSTEM_PROMPT_SECTION_DISPLAY_CHARS,
  buildSystemPromptPanelData,
  displaySections,
  isDisplayTruncated,
  replaySystemPrompt,
  systemPromptCopyText,
} from "../src/extension/core/system-prompt";

/** 一条 system 消息（默认为“首条完整提示词”）。 */
function system(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { role: "system", content: "", ...patch };
}

describe("replaySystemPrompt", () => {
  it("没有 system 消息时给原因（不猜造内容）", () => {
    expect(replaySystemPrompt([]).unavailable).toBe("no-system-message");
    expect(replaySystemPrompt([{ role: "user", content: "hi" }]).unavailable).toBe("no-system-message");
  });

  it("首条消息就是完整提示词：content 在前、sections 按插入序拼", () => {
    const read = replaySystemPrompt([
      system({ sections: { preamble: "PRE", tools: "TOOLS", cwd: "CWD" } }),
      { role: "user", content: "hi" },
    ]);
    expect(read.record?.text).toBe("PRE\n\nTOOLS\n\nCWD");
    expect(read.record?.sections.map((section) => section.name)).toEqual(["preamble", "tools", "cwd"]);
    expect(read.record?.systemMessageCount).toBe(1);
  });

  it("后续 system 消息是补丁：sections 覆盖同名、null 删除、新段追加到末尾", () => {
    const read = replaySystemPrompt([
      system({ sections: { preamble: "PRE", rules: "RULES", cwd: "CWD" } }),
      system({ sections: { rules: "RULES-V2", docs: "DOCS", cwd: null } }),
    ]);
    expect(read.record?.sections).toEqual([
      { name: "preamble", text: "PRE" },
      { name: "rules", text: "RULES-V2" },
      { name: "docs", text: "DOCS" },
    ]);
    // 覆盖保留原位置、删除彻底消失、新段附在末尾（与 pi 的 Map 语义一致）。
    expect(read.record?.text).toBe("PRE\n\nRULES-V2\n\nDOCS");
  });

  it("后续 content 追加到提示词（多段之间用空行分隔）", () => {
    const read = replaySystemPrompt([
      system({ content: "BASE" }),
      system({ content: "EXTRA" }),
      system({ content: [{ type: "text", text: "BLOCK" }, { type: "image", data: "x" }] }),
    ]);
    expect(read.record?.text).toBe("BASE\n\nEXTRA\n\nBLOCK");
  });

  it("补丁不带 sections 时不会清空已有分段", () => {
    const read = replaySystemPrompt([
      system({ sections: { preamble: "PRE", tools: "TOOLS" } }),
      system({ toolsAdded: [{ name: "grep" }] }),
    ]);
    expect(read.record?.text).toBe("PRE\n\nTOOLS");
    expect(read.record?.tools).toEqual(["grep"]);
  });

  it("toolsAdded / toolsRemoved 是对象，按名字增删（不是字符串数组）", () => {
    const read = replaySystemPrompt([
      system({ sections: { preamble: "PRE" } }),
      system({ toolsAdded: [{ name: "grep" }, { name: "pi_subagent" }] }),
      system({ toolsRemoved: [{ name: "grep" }], toolsAdded: [{ name: "ssh" }] }),
    ]);
    expect(read.record?.tools).toEqual(["pi_subagent", "ssh"]);
    expect(read.record?.systemMessageCount).toBe(3);
  });

  it("纯工具补丁（无 content、无 sections）视为拿不到正文", () => {
    const read = replaySystemPrompt([system({ toolsAdded: [{ name: "grep" }] })]);
    expect(read.record).toBeNull();
    expect(read.unavailable).toBe("no-system-message");
  });

  it("时间戳取首条 system 消息", () => {
    const read = replaySystemPrompt([
      system({ timestamp: 100, sections: { preamble: "P" } }),
      system({ timestamp: 200, sections: { rules: "R" } }),
    ]);
    expect(read.record?.timestamp).toBe(100);
  });
});

describe("展示折叠", () => {
  it("超长分段只在展示时折叠，record.text 保持完整", () => {
    const huge = "x".repeat(SYSTEM_PROMPT_SECTION_DISPLAY_CHARS + 10);
    const read = replaySystemPrompt([system({ sections: { project_context: huge } })]);
    const record = read.record!;
    expect(isDisplayTruncated(record)).toBe(true);
    const [section] = displaySections(record);
    expect(section?.truncated).toBe(true);
    expect(section?.totalChars).toBe(huge.length);
    expect(section?.text.length).toBe(SYSTEM_PROMPT_SECTION_DISPLAY_CHARS);
    // 复制用的是 record.text：必须是完整文本。
    expect(record.text.length).toBe(huge.length);
  });

  it("普通分段不折叠", () => {
    const read = replaySystemPrompt([system({ sections: { preamble: "PRE" } })]);
    expect(isDisplayTruncated(read.record!)).toBe(false);
    expect(displaySections(read.record!)[0]).toMatchObject({ truncated: false, totalChars: 3, text: "PRE" });
  });

  it("content 与 sections 并存时两段都参与展示（content 在前，与 pi 一致）", () => {
    const read = replaySystemPrompt([system({ content: "BASE", sections: { rules: "RULES" } })]);
    const record = read.record!;
    expect(record.text).toBe("BASE\n\nRULES");
    expect(displaySections(record).map((section) => section.name)).toEqual(["content", "rules"]);
    expect(displaySections(record)[0]?.text).toBe("BASE");
  });

  it("被清空（空字符串）的分段不在展示里占位", () => {
    const read = replaySystemPrompt([system({ sections: { preamble: "PRE", rules: "" } })]);
    expect(displaySections(read.record!).map((section) => section.name)).toEqual(["preamble"]);
  });
});

describe("buildSystemPromptPanelData", () => {
  const base = { sessionName: "S", modelName: "M", messageCount: 3 };

  it("四种降级各自可达（无会话 / 无消息 / 无 system 消息 / 拉取失败）", () => {
    expect(buildSystemPromptPanelData({ ...base, hasSession: false }).read.unavailable).toBe("no-session");
    expect(buildSystemPromptPanelData({ ...base, hasSession: true, messages: [] }).read.unavailable).toBe("no-messages");
    expect(
      buildSystemPromptPanelData({ ...base, hasSession: true, messages: [{ role: "user", content: "hi" }] }).read
        .unavailable,
    ).toBe("no-system-message");
    const failed = buildSystemPromptPanelData({ ...base, hasSession: true, error: "boom" });
    expect(failed.read.unavailable).toBe("read-failed");
    expect(failed.read.detail).toBe("boom");
  });

  it("有提示词时带上分段与折叠标记", () => {
    const data = buildSystemPromptPanelData({
      ...base,
      hasSession: true,
      messages: [{ role: "system", sections: { preamble: "P", project_context: "x".repeat(50_000) } }],
    });
    expect(data.sections.map((section) => section.name)).toEqual(["preamble", "project_context"]);
    expect(data.displayTruncated).toBe(true);
  });
});

describe("systemPromptCopyText", () => {
  it("copy 给完整文本（不是折叠后的分段），copy-json 给 replay 结果 JSON", () => {
    const data = buildSystemPromptPanelData({
      sessionName: "S",
      modelName: "M",
      messageCount: 1,
      hasSession: true,
      messages: [{ role: "system", sections: { project_context: "y".repeat(50_000) } }],
    });
    const text = systemPromptCopyText(data, "copy");
    expect(text?.length).toBe(50_000);
    expect(text).not.toContain("已折叠");
    const json = systemPromptCopyText(data, "copy-json");
    expect(JSON.parse(json ?? "{}")).toMatchObject({ sections: [{ name: "project_context" }] });
  });

  it("没有提示词时返回 null（宿主据此只提示、不写剪贴板）", () => {
    const data = buildSystemPromptPanelData({ sessionName: "S", modelName: "M", messageCount: 0, hasSession: false });
    expect(systemPromptCopyText(data, "copy")).toBeNull();
    expect(systemPromptCopyText(data, "copy-json")).toBeNull();
  });
});
