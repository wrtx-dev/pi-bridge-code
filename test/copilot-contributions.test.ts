/**
 * Copilot 贡献点的跨版本守卫。
 *
 * 背景（实测 VS Code 1.149）：`contributes.chatParticipants[].locations` 从 1.95 起就受提案
 * `chatParticipantAdditions` 控制（1.95 的贡献点 schema 里甚至没有这个字段），声明它会让**整个
 * 贡献点被丢弃**，随后 `createChatParticipant` 报「未声明」：
 *
 *   [khChen.pi-bridge]: Extension 'khChen.pi-bridge' CANNOT use API proposal: chatParticipantAdditions.
 *   Error: chatParticipant must be declared in package.json: piBridge.pi
 *
 * 所以这里用**白名单**而不是黑名单：新增字段前必须先确认它不受提案控制。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  contributes: {
    chatParticipants?: Array<Record<string, unknown>>;
    languageModelTools?: Array<Record<string, unknown>>;
    configuration?: { properties?: Record<string, unknown> };
  };
};

/**
 * `chatParticipants[]` 允许的字段（1.95 与 1.149 的贡献点 schema 都接受且不检查提案）。
 *
 * 明确**不要**加：
 * - `locations`：提案 `chatParticipantAdditions`（1.95 的 schema 里就没有它；缺省按 1.95 源码是 panel）；
 * - `isDefault` / `modes`：提案 `defaultChatParticipant`。
 */
const ALLOWED_PARTICIPANT_KEYS = new Set([
  // 当前在用（package.json 的 chatParticipants[0]）
  "id",
  "name",
  "fullName",
  "description",
  "isSticky",
  "disambiguation",
  // 1.95 的 schema 里已存在且不做提案检查，但本批未用——要用时请先核对 1.95/1.149 两侧 schema：
  // sampleRequest / when / commands
]);

/** `disambiguation[]` 的允许字段；1.95 schema 必填 `category`/`description`/`examples`，`categoryName` 可选（已废弃）。 */
const ALLOWED_DISAMBIGUATION_KEYS = new Set(["category", "categoryName", "description", "examples"]);

/** `commands[]` 的允许键名：仅用于拦拼写错误；`commands` 本身跨版本未核对，启用前请先验 schema。 */
const ALLOWED_COMMAND_KEYS = new Set(["name", "description", "sampleRequest", "when", "isSticky", "disambiguation"]);

/** `languageModelTools[]` 允许的字段（1.95 schema 的 properties 集合）。 */
const ALLOWED_TOOL_KEYS = new Set([
  "name",
  "toolReferenceName",
  "displayName",
  "userDescription",
  "modelDescription",
  "inputSchema",
  "when",
  "tags",
  "canBeReferencedInPrompt",
  // 未用、待核对：icon（1.95 schema 有，但加前请在两侧宿主确认不受提案控制）
]);

describe("chatParticipants 贡献点", () => {
  const participants = pkg.contributes.chatParticipants ?? [];

  it("顶层只用已确认安全的字段（受提案控制的字段会让整个贡献点被丢弃）", () => {
    for (const participant of participants) {
      const unknown = Object.keys(participant).filter((key) => !ALLOWED_PARTICIPANT_KEYS.has(key));
      expect(unknown, `未确认安全的字段：${unknown.join(", ")}`).toEqual([]);
    }
  });

  it("id / name / fullName / description 必填且 name 合法", () => {
    expect(participants.length).toBeGreaterThan(0);
    for (const participant of participants) {
      expect(typeof participant.name, "name 必须是字符串").toBe("string");
      expect(String(participant.name)).toMatch(/^[\w-]+$/);
      for (const key of ["id", "name", "fullName", "description"]) {
        expect(participant[key], `${key} 必填且不能为空`).toBeTruthy();
      }
    }
  });

  it("disambiguation 项的字段与必填项合法", () => {
    for (const participant of participants) {
      if (participant.disambiguation === undefined) continue;
      expect(Array.isArray(participant.disambiguation), "disambiguation 必须是数组").toBe(true);
      for (const entry of participant.disambiguation as Array<Record<string, unknown>>) {
        const unknown = Object.keys(entry).filter((key) => !ALLOWED_DISAMBIGUATION_KEYS.has(key));
        expect(unknown, `disambiguation 里未确认安全的字段：${unknown.join(", ")}`).toEqual([]);
        for (const key of ["category", "description"]) {
          expect(entry[key], `disambiguation.${key} 必填`).toBeTruthy();
        }
        expect(Array.isArray(entry.examples) && entry.examples.length > 0, "examples 至少一条").toBe(true);
      }
    }
  });

  it("commands 项的字段名与必填合法（仅拼写守卫，不代表跨版本已核对）", () => {
    for (const participant of participants) {
      if (participant.commands === undefined) continue;
      expect(Array.isArray(participant.commands), "commands 必须是数组").toBe(true);
      for (const entry of participant.commands as Array<Record<string, unknown>>) {
        const unknown = Object.keys(entry).filter((key) => !ALLOWED_COMMAND_KEYS.has(key));
        expect(unknown, `commands 里未确认安全的字段：${unknown.join(", ")}`).toEqual([]);
        expect(entry.name, "commands[].name 必填").toBeTruthy();
      }
    }
  });
});

describe("languageModelTools 贡献点", () => {
  const tools = pkg.contributes.languageModelTools ?? [];

  it("顶层只用已确认安全的字段", () => {
    for (const tool of tools) {
      const unknown = Object.keys(tool).filter((key) => !ALLOWED_TOOL_KEYS.has(key));
      expect(unknown, `未确认安全的字段：${unknown.join(", ")}`).toEqual([]);
    }
  });

  it("必填字段齐备，name 合法且不占用 copilot_/vscode_ 前缀", () => {
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(typeof tool.name, "name 必须是字符串").toBe("string");
      expect(typeof tool.displayName, "displayName 必须是字符串").toBe("string");
      expect(typeof tool.modelDescription, "modelDescription 必须是字符串").toBe("string");
      expect(String(tool.name)).toMatch(/^[\w-]+$/);
      expect(String(tool.name).startsWith("copilot_") || String(tool.name).startsWith("vscode_")).toBe(false);
    }
  });

  it("canBeReferencedInPrompt 必须配 toolReferenceName", () => {
    for (const tool of tools) {
      if (tool.canBeReferencedInPrompt) expect(typeof tool.toolReferenceName).toBe("string");
    }
  });

  it("子代理 role 是自由字符串（自定义角色不能用 enum 钉死）", () => {
    const subagent = tools.find((tool) => tool.name === "pi-bridge_subagent") as
      | { inputSchema?: { properties?: Record<string, unknown> } }
      | undefined;
    const role = subagent?.inputSchema?.properties?.role as { type?: string; enum?: unknown } | undefined;
    expect(role?.type).toBe("string");
    // `piBridge.subagentRoles` 支持任意自定义 id，枚举会让它们在 Chat 里用不了。
    expect(role?.enum).toBeUndefined();
  });

  it("when 引用的配置键真实存在（拼错只会恒假，贡献点照样被接受）", () => {
    const properties = pkg.contributes.configuration?.properties ?? {};
    for (const tool of tools) {
      const when = tool.when;
      if (typeof when !== "string") continue;
      const match = /^config\.([\w.]+)$/.exec(when.trim());
      expect(match, `when 只支持 config.<key> 形式：${when}`).not.toBeNull();
      expect(properties[match?.[1] ?? ""], `when 引用的配置 ${match?.[1]} 不存在`).toBeDefined();
    }
  });

  it("工具名与 toolReferenceName 唯一（重复时宿主只保留一个，且只打 warning）", () => {
    const names = tools.map((tool) => String(tool.name));
    expect(new Set(names).size).toBe(names.length);
    const references = tools.map((tool) => tool.toolReferenceName).filter((value) => typeof value === "string");
    expect(new Set(references).size).toBe(references.length);
  });
});
