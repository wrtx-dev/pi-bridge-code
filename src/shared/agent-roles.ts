/**
 * 子代理的"角色"：v1 只改提示词与只读工具子集，后续可扩展为独立配置。
 *
 * 宿主（`/pi-agent`）与 pi 进程内的 `pi_subagent` 工具**共用这一份定义**，
 * 保证同一个 role 在两条入口下行为一致。
 */

/** 只读子代理允许的工具全集；角色只能在这个集合里收窄。 */
export const READONLY_SUBAGENT_TOOLS = ["read", "grep", "find", "ls"] as const;

/**
 * 回给模型的文本上限（32k 字符）。
 *
 * 子代理报告、诊断报告、选区报告都可能很长，整段塞回上下文会挤爆窗口；
 * 宿主命令入口、`pi_subagent` 与 Copilot 工具入口共用这一个值，避免口径不同。
 */
export const MAX_MODEL_TEXT = 32_000;

export type ReadonlyTool = (typeof READONLY_SUBAGENT_TOOLS)[number];

/** 一个角色：标题 + 指令 + 可选工具子集（缺省用全集）。 */
export interface AgentRole {
  id: string;
  title: string;
  instructions: string;
  tools?: readonly string[];
}

/** 用户覆盖角色时允许改的字段（`piBridge.subagentRoles`）。 */
export interface AgentRoleOverride {
  title?: string;
  instructions?: string;
  tools?: readonly string[];
}

export const DEFAULT_AGENT_ROLE = "explore";

/** 内置角色：探索 / 评审 / 测试分析，都只读。 */
export const BUILTIN_AGENT_ROLES: Record<string, AgentRole> = {
  explore: {
    id: "explore",
    title: "Explorer",
    instructions:
      "You explore an unfamiliar codebase. Locate the relevant files, trace how the pieces connect, and report what matters. Prefer reading and searching over guessing.",
  },
  review: {
    id: "review",
    title: "Reviewer",
    instructions:
      "You review code for correctness, regressions and missing edge cases. Read the implementation and its tests, then report concrete findings with file paths and line numbers. Do not restate the code.",
  },
  test: {
    id: "test",
    title: "Test analyst",
    instructions:
      "You analyze tests: what is covered, what is missing, and why a failing test fails. Read the test files and the code under test. Report the smallest failing path and the evidence for it.",
  },
};

/** 把任意工具列表收窄到只读集合；空结果表示用全集。 */
export function clampTools(tools: readonly string[] | undefined): readonly ReadonlyTool[] {
  if (!tools || tools.length === 0) return READONLY_SUBAGENT_TOOLS;
  const allowed = new Set<string>(READONLY_SUBAGENT_TOOLS);
  const kept = tools.map((tool) => tool.trim()).filter((tool) => allowed.has(tool));
  return kept.length > 0 ? (kept as ReadonlyTool[]) : READONLY_SUBAGENT_TOOLS;
}

/** 只取自有属性，避免 constructor/__proto__ 命中 Object.prototype（T223）。 */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** 保留字键：不往普通对象上写，避免 __proto__ 写穿（T223）。 */
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * 解析角色：未知 id 回退到默认角色（不报错，避免一个手误让任务跑不起来）。
 *
 * @param id 角色 id（可为空）
 * @param overrides 用户配置里的覆盖项
 */
export function resolveAgentRole(
  id: string | undefined,
  overrides: Record<string, AgentRoleOverride> = {},
): AgentRole {
  const key = (id ?? "").trim().toLowerCase() || DEFAULT_AGENT_ROLE;
  const base = own(BUILTIN_AGENT_ROLES, key);
  const override = own(overrides, key);
  if (!base) {
    // 自定义角色：允许只给 instructions 就用，标题回退成 id。
    if (override?.instructions) {
      return {
        id: key,
        title: override.title?.trim() || key,
        instructions: override.instructions,
        tools: clampTools(override.tools),
      };
    }
    return own(BUILTIN_AGENT_ROLES, DEFAULT_AGENT_ROLE) as AgentRole;
  }
  return {
    id: key,
    title: override?.title?.trim() || base.title,
    instructions: override?.instructions?.trim() || base.instructions,
    tools: clampTools(override?.tools ?? base.tools),
  };
}

/** 解析 `piBridge.subagentRoles` 的 JSON 覆盖；非法输入返回空表。 */
export function parseAgentRoleOverrides(raw: unknown): Record<string, AgentRoleOverride> {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return {};
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const result: Record<string, AgentRoleOverride> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const record = value as Record<string, unknown>;
    const override: AgentRoleOverride = {};
    if (typeof record.title === "string" && record.title.trim()) override.title = record.title.trim();
    if (typeof record.instructions === "string" && record.instructions.trim()) {
      override.instructions = record.instructions.trim();
    }
    if (Array.isArray(record.tools)) {
      override.tools = record.tools.filter((tool): tool is string => typeof tool === "string");
    }
    if (Object.keys(override).length > 0) {
      const normalized = key.trim().toLowerCase();
      if (!normalized || RESERVED_KEYS.has(normalized)) continue;
      result[normalized] = override;
    }
  }
  return result;
}

/** 组装子代理的最终提示词：角色指令 + 只读约束 + 任务。 */
export function buildSubagentPrompt(task: string, role: AgentRole): string {
  return [
    `You are a ${role.title} subagent. ${role.instructions}`,
    "",
    "You are read-only: you cannot modify files and you cannot run shell commands.",
    "Report findings with file paths and line numbers, and quote the relevant code where it matters.",
    "",
    "Task:",
    task.trim(),
  ].join("\n");
}

/** `/pi-agent` 的参数：任务 + 可选角色。 */
export interface AgentCommandArgs {
  task: string;
  roleId: string;
}

/**
 * 解析 `/pi-agent [--role <id>] <任务>`。
 *
 * - `--role` 可写在任意位置，`--role=x` 与 `--role x` 都接受；
 * - 剩余文本整体作为任务，保留换行；
 * - 没给角色时用默认角色。
 */
export function parseAgentArgs(rest: string): AgentCommandArgs {
  let text = rest;
  let roleId = DEFAULT_AGENT_ROLE;
  const pattern = /(?:^|\s)--role(?:=|\s+)([A-Za-z0-9_-]+)/;
  const match = pattern.exec(text);
  if (match) {
    roleId = (match[1] ?? DEFAULT_AGENT_ROLE).toLowerCase();
    text = text.replace(pattern, " ");
  }
  return { task: text.trim(), roleId };
}
