/**
 * 子代理角色：解析、覆盖、工具收窄与提示词组装。
 */
import { describe, expect, it } from "vitest";
import {
  buildSubagentPrompt,
  clampTools,
  DEFAULT_AGENT_ROLE,
  parseAgentArgs,
  parseAgentRoleOverrides,
  READONLY_SUBAGENT_TOOLS,
  resolveAgentRole,
} from "../src/shared/agent-roles";

describe("resolveAgentRole", () => {
  it("默认角色是 explore", () => {
    expect(resolveAgentRole(undefined).id).toBe(DEFAULT_AGENT_ROLE);
    expect(resolveAgentRole("").id).toBe("explore");
  });

  it("内置角色可选", () => {
    expect(resolveAgentRole("review").title).toBe("Reviewer");
    expect(resolveAgentRole("TEST").id).toBe("test");
  });

  it("未知角色回退默认，不抛错", () => {
    expect(resolveAgentRole("nope").id).toBe("explore");
  });

  it("constructor/__proto__ 不走原型链（T223）", () => {
    expect(resolveAgentRole("constructor").id).toBe("explore");
    expect(resolveAgentRole("constructor").title).toBe("Explorer");
    expect(resolveAgentRole("__proto__").id).toBe("explore");
    const overrides = parseAgentRoleOverrides({ __proto__: { title: "X" }, constructor: { title: "Y" } });
    expect(Object.keys(overrides)).toEqual([]);
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });

  it("覆盖只改给出的字段", () => {
    const role = resolveAgentRole("review", { review: { title: "审稿人" } });
    expect(role.title).toBe("审稿人");
    expect(role.instructions).toContain("review");
  });

  it("自定义角色只要有 instructions 就能用", () => {
    const role = resolveAgentRole("security", {
      security: { instructions: "Look for injection risks.", tools: ["grep", "read"] },
    });
    expect(role).toMatchObject({ id: "security", title: "security" });
    expect(role.tools).toEqual(["grep", "read"]);
  });
});

describe("clampTools", () => {
  it("只保留只读工具；全被过滤掉时回退全集", () => {
    expect(clampTools(["read", "bash", "write"])).toEqual(["read"]);
    expect(clampTools(["bash"])).toEqual(READONLY_SUBAGENT_TOOLS);
    expect(clampTools(undefined)).toEqual(READONLY_SUBAGENT_TOOLS);
  });
});

describe("parseAgentRoleOverrides", () => {
  it("接受对象或 JSON 字符串，忽略非法项", () => {
    expect(parseAgentRoleOverrides({ review: { title: "R" } })).toEqual({ review: { title: "R" } });
    expect(parseAgentRoleOverrides('{"review":{"instructions":"x"}}')).toEqual({
      review: { instructions: "x" },
    });
    expect(parseAgentRoleOverrides("not json")).toEqual({});
    expect(parseAgentRoleOverrides([1, 2])).toEqual({});
    expect(parseAgentRoleOverrides({ review: "x" })).toEqual({});
  });
});

describe("parseAgentArgs", () => {
  it("默认角色与任务", () => {
    expect(parseAgentArgs("找出登录入口")).toEqual({ task: "找出登录入口", roleId: "explore" });
  });

  it("--role=x 与 --role x 都能解析，并从任务里剥离", () => {
    expect(parseAgentArgs("--role review 审一下这个 diff")).toEqual({
      task: "审一下这个 diff",
      roleId: "review",
    });
    expect(parseAgentArgs("看看测试 --role=test")).toEqual({ task: "看看测试", roleId: "test" });
  });

  it("保留任务里的换行", () => {
    expect(parseAgentArgs("第一行\n第二行").task).toBe("第一行\n第二行");
  });
});

describe("buildSubagentPrompt", () => {
  it("包含角色指令、只读约束与任务", () => {
    const text = buildSubagentPrompt("找登录入口", resolveAgentRole("explore"));
    expect(text).toContain("Explorer");
    expect(text).toContain("read-only");
    expect(text).toContain("找登录入口");
  });
});
