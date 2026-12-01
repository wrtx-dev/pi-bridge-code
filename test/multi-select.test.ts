/**
 * 多选降级编解码：把 `ask_user_question` 的 `input` 形态解析成选项表，再把勾选结果拼回去。
 *
 * 真实载荷来自 `@juicesharp/rpiv-ask-user-question` 的 `rpc-fallback.ts`：
 * `title` = 问题 + 编号选项表 + 说明，`placeholder` = `1,3; custom answer`。
 */
import { describe, expect, it } from "vitest";
import { parseMultiSelectRequest, serializeMultiSelect } from "../src/shared/multi-select";

const QUESTION = "哪些平台需要发布？";
const OPTIONS = ["1. macOS — 桌面端\n2. Windows — 桌面端\n3. Linux — 服务器"].join("\n");
const INSTRUCTIONS =
  'Enter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.';
const PLACEHOLDER = "1,3; custom answer";

describe("多选降级解析", () => {
  it("解析出问题、选项与说明", () => {
    const form = parseMultiSelectRequest(`[Scope] ${QUESTION}\n\n${OPTIONS}\n\n${INSTRUCTIONS}`, PLACEHOLDER);
    expect(form).not.toBeNull();
    expect(form?.question).toBe(`[Scope] ${QUESTION}`);
    expect(form?.options).toEqual([
      { label: "macOS", description: "桌面端" },
      { label: "Windows", description: "桌面端" },
      { label: "Linux", description: "服务器" },
    ]);
    expect(form?.instructions).toBe(INSTRUCTIONS);
  });

  it("说明缺失或选项没有描述也能解析", () => {
    const form = parseMultiSelectRequest(`选一个\n\n1. 甲\n2. 乙`, PLACEHOLDER);
    expect(form?.options).toEqual([{ label: "甲" }, { label: "乙" }]);
    expect(form?.instructions).toBe("");
  });

  it("placeholder 不是扩展常量时不当多选（避免误判普通输入框）", () => {
    expect(parseMultiSelectRequest(`问题\n\n${OPTIONS}`, undefined)).toBeNull();
    expect(parseMultiSelectRequest(`问题\n\n${OPTIONS}`, "type something...")).toBeNull();
    expect(parseMultiSelectRequest(`问题\n\n${OPTIONS}`, "1,3")).toBeNull();
  });

  it("没有编号选项表、或编号不连续时不当多选", () => {
    expect(parseMultiSelectRequest("问题\n\n随便聊聊", PLACEHOLDER)).toBeNull();
    expect(parseMultiSelectRequest("问题\n\n1. 甲\n2. 乙", PLACEHOLDER)).not.toBeNull();
    // 编号跳号更像正文里恰好有编号，不升级成表单。
    expect(parseMultiSelectRequest("问题\n\n1. 甲\n3. 丙", PLACEHOLDER)).toBeNull();
    // 只有一行选项也不够。
    expect(parseMultiSelectRequest("问题\n\n1. 甲", PLACEHOLDER)).toBeNull();
  });
});

describe("多选结果序列化", () => {
  it("只勾选项：升序去重后用逗号连接", () => {
    expect(serializeMultiSelect([3, 1, 3], "")).toBe("1,3");
  });

  it("只填自定义答案：原样返回（扩展按 custom 处理）", () => {
    expect(serializeMultiSelect([], "  我自己的答案  ")).toBe("我自己的答案");
  });

  it("两者都有：分号分隔，与扩展的解析一致", () => {
    expect(serializeMultiSelect([2], "补充说明")).toBe("2; 补充说明");
  });

  it("都没给：空串（扩展视为有意的空提交）", () => {
    expect(serializeMultiSelect([], "   ")).toBe("");
  });
});
