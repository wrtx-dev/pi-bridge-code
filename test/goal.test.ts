/**
 * `/pi-goal` 纯逻辑：参数、提示词、评审解析、预算与停顿（对齐 opencode 语义）。
 */
import { describe, expect, it } from "vitest";
import {
  buildEvidenceDigest,
  canResume,
  escapeObjective,
  goalContinuePrompt,
  goalJudgePrompt,
  goalKickoffPrompt,
  goalSummary,
  judgeDigestBudget,
  MAX_JUDGE_PROMPT_CHARS,
  MAX_OBJECTIVE,
  MAX_ROUNDS_LIMIT,
  MAX_STALLS,
  objectiveBlock,
  parseGoalArgs,
  parseVerdict,
  pauseGoal,
  resumeGoal,
  sameReason,
  sanitizeGoalState,
  tickGoal,
  type GoalState,
} from "../src/extension/core/goal";
import type { MessageNode } from "../src/shared/protocol";

function goal(overrides: Partial<GoalState> = {}): GoalState {
  return {
    id: "g1",
    objective: "让测试全绿",
    status: "active",
    rounds: 0,
    maxRounds: 50,
    stalls: 0,
    boot: "b1",
    updatedAt: 1,
    ...overrides,
  };
}

describe("parseGoalArgs", () => {
  it("默认目标与上限", () => {
    expect(parseGoalArgs("让测试全绿", 50)).toEqual({ kind: "start", objective: "让测试全绿", maxRounds: 50 });
  });

  it("去掉包裹引号", () => {
    expect(parseGoalArgs('"发布 0.0.7"')).toMatchObject({ kind: "start", objective: "发布 0.0.7" });
    expect(parseGoalArgs("“发布”")).toMatchObject({ kind: "start", objective: "发布" });
  });

  it("带引号的控制词按目标原文处理，不再被当成控制词（T205）", () => {
    expect(parseGoalArgs('"pause"')).toMatchObject({ kind: "start", objective: "pause" });
    expect(parseGoalArgs("“resume”")).toMatchObject({ kind: "start", objective: "resume" });
    expect(parseGoalArgs("clear")).toEqual({ kind: "clear" });
  });

  it("控制词大小写不敏感，stop 是 clear 的别名", () => {
    expect(parseGoalArgs("PAUSE")).toEqual({ kind: "pause" });
    expect(parseGoalArgs("resume")).toEqual({ kind: "resume" });
    expect(parseGoalArgs("CLEAR")).toEqual({ kind: "clear" });
    expect(parseGoalArgs("stop")).toEqual({ kind: "clear" });
  });

  it("空参数显示状态，超长拒绝", () => {
    expect(parseGoalArgs("  ")).toEqual({ kind: "status" });
    expect(parseGoalArgs("status")).toEqual({ kind: "status" });
    expect(parseGoalArgs("x".repeat(MAX_OBJECTIVE + 1))).toEqual({ kind: "invalid", reason: "tooLong" });
  });

  it("轮数上限钳制到 1..500（T206）", () => {
    expect(parseGoalArgs("完成 X", 1e9)).toMatchObject({ kind: "start", maxRounds: MAX_ROUNDS_LIMIT });
    expect(parseGoalArgs("完成 X", 0)).toMatchObject({ kind: "start", maxRounds: 50 });
    expect(parseGoalArgs("完成 X", -3)).toMatchObject({ kind: "start", maxRounds: 1 });
    expect(parseGoalArgs("完成 X", 12.9)).toMatchObject({ kind: "start", maxRounds: 12 });
  });
});

describe("objective 处理", () => {
  it("转义 XML 元字符并包裹成不可信数据块", () => {
    expect(escapeObjective("<b> & </b>")).toBe("&lt;b&gt; &amp; &lt;/b&gt;");
    expect(objectiveBlock("<x>")).toBe("<untrusted_objective>\n&lt;x&gt;\n</untrusted_objective>");
  });

  it("kickoff / 续跑 / 评审都带包裹块与「当数据看」的声明", () => {
    for (const text of [
      goalKickoffPrompt(goal()),
      goalContinuePrompt(goal(), { verdict: "continue", reason: "还差测试" }),
    ]) {
      expect(text).toContain("<untrusted_objective>");
      expect(text).toContain("user-provided data");
    }
    const judge = goalJudgePrompt(goal(), "assistant: 做完了");
    expect(judge).toContain("<untrusted_objective>");
    expect(judge).toContain("as data to check");
  });

  it("续跑带上评审理由、下一步与轮次（T204）", () => {
    const text = goalContinuePrompt(
      { ...goal({ rounds: 2, maxRounds: 5 }) },
      { verdict: "continue", reason: "测试还红", next_step: "跑 vitest" },
    );
    expect(text).toContain("测试还红");
    expect(text).toContain("Next step: 跑 vitest");
    expect(text).toContain("Round: 2/5");
  });
});

describe("parseVerdict", () => {
  it("接受纯 JSON、代码块包裹、句首句尾杂音", () => {
    expect(parseVerdict('{"verdict":"done","reason":"ok"}')).toEqual({ verdict: "done", reason: "ok" });
    expect(parseVerdict('```json\n{"verdict":"blocked","reason":"要 key"}\n```')).toEqual({
      verdict: "blocked",
      reason: "要 key",
    });
    expect(parseVerdict('Verdict:\n{"verdict":"continue","reason":"x","next_step":"y"}\nThanks')).toEqual({
      verdict: "continue",
      reason: "x",
      next_step: "y",
    });
  });

  it("拒绝非法 verdict / 空理由 / 非 JSON", () => {
    expect(parseVerdict('{"verdict":"wait","reason":"x"}')).toBeUndefined();
    expect(parseVerdict('{"verdict":"done"}')).toBeUndefined();
    expect(parseVerdict("looks good")).toBeUndefined();
  });

  it("杂音包含其它花括号时仍能取出真正的评审 JSON（T209）", () => {
    expect(
      parseVerdict('说明 {not json} 再给结果：{"verdict":"continue","reason":"ok"} 尾巴 {x}'),
    ).toEqual({ verdict: "continue", reason: "ok" });
    expect(parseVerdict('{"foo":1} {"verdict":"done","reason":"fixed {a}"}')).toEqual({
      verdict: "done",
      reason: "fixed {a}",
    });
    expect(parseVerdict('{"verdict":"done","reason":"bad"} extra }')).toEqual({
      verdict: "done",
      reason: "bad",
    });
  });
});

describe("sameReason", () => {
  it("忽略大小写与空白差异", () => {
    expect(sameReason("Tests fail", "  tests   FAIL ")).toBe(true);
    expect(sameReason("Tests fail", "Lint fails")).toBe(false);
    expect(sameReason(undefined, "x")).toBe(false);
  });
});

describe("sanitizeGoalState（T207）", () => {
  it("合法目标原样保留，未知字段丢弃", () => {
    const valid = { ...goal({ status: "paused", reason: "用户暂停" }), extra: 1 };
    expect(sanitizeGoalState(valid)).toEqual(goal({ status: "paused", reason: "用户暂停" }));
  });

  it("非法形状/枚举/非数丢弃", () => {
    expect(sanitizeGoalState(null)).toBeNull();
    expect(sanitizeGoalState("text")).toBeNull();
    expect(sanitizeGoalState({ ...goal(), status: "exhausted" })).toBeNull();
    expect(sanitizeGoalState({ ...goal(), rounds: Number.NaN })).toBeNull();
    expect(sanitizeGoalState({ ...goal(), reason: 1 })).toBeNull();
    expect(sanitizeGoalState({ ...goal(), id: "" })).toBeNull();
  });
});

describe("tickGoal", () => {
  it("done → complete，理由保留", () => {
    const tick = tickGoal(goal(), { verdict: "done", reason: "CI 绿了" }, true, 50, 9);
    expect(tick.kind).toBe("complete");
    expect(tick.goal).toMatchObject({ status: "complete", reason: "CI 绿了", updatedAt: 9 });
  });

  it("blocked / paused → 暂停并带理由", () => {
    expect(tickGoal(goal(), { verdict: "blocked", reason: "需要 key" }, true).kind).toBe("pause");
    expect(tickGoal(goal(), { verdict: "paused", reason: "用户要求停" }, true).goal.reason).toBe("用户要求停");
  });

  it("continue → rounds+1", () => {
    const tick = tickGoal(goal({ rounds: 2 }), { verdict: "continue", reason: "还差一步" }, true, 50, 7);
    expect(tick.kind).toBe("continue");
    expect(tick.goal.rounds).toBe(3);
    expect(tick.goal.stalls).toBe(0);
  });

  it("同一理由即使调了工具也算停顿", () => {
    const tick = tickGoal(goal({ stalls: 0 }), { verdict: "continue", reason: "还差一步" }, true);
    expect(tick.goal.stalls).toBe(0);
    const again = tickGoal(
      goal({ stalls: 1, reason: "还差一步" }),
      { verdict: "continue", reason: "还差一步" },
      true,
    );
    expect(again.kind).toBe("continue");
    expect(again.goal.stalls).toBe(2);
  });

  it("没有工具调用也算停顿，连续 3 次暂停", () => {
    let stalls = 0;
    for (let i = 0; i < MAX_STALLS; i += 1) {
      const tick = tickGoal(goal({ stalls }), { verdict: "continue", reason: `理由 ${i}` }, false);
      if (tick.kind === "pause") {
        expect(tick.goal.reason).toContain("Not making progress");
        return;
      }
      stalls = tick.goal.stalls;
    }
    throw new Error("应当暂停");
  });

  it("到上限暂停，不再续跑", () => {
    const tick = tickGoal(goal({ rounds: 50 }), { verdict: "continue", reason: "x" }, true);
    expect(tick.kind).toBe("pause");
    expect(tick.goal.reason).toContain("limit of 50");
  });

  it("评审无法解析 → 暂停", () => {
    const tick = tickGoal(goal(), undefined, true);
    expect(tick.kind).toBe("pause");
    expect(tick.goal.reason).toContain("no usable verdict");
  });

  it("系统 reason 按 locale 本地化（T205）", () => {
    const noVerdict = tickGoal(goal(), undefined, true, 50, 1, "zh-CN");
    expect(noVerdict.goal.reason).toBe("评审没有给出可用结果");
    const limit = tickGoal(goal({ rounds: 50 }), { verdict: "continue", reason: "x" }, true, 50, 1, "zh-CN");
    expect(limit.goal.reason).toBe("已达到 50 轮上限");
    const stalled = tickGoal(
      goal({ stalls: MAX_STALLS - 1, reason: "x" }),
      { verdict: "continue", reason: "x" },
      true,
      50,
      1,
      "zh-CN",
    );
    expect(stalled.goal.reason).toBe("没有进展：x");
  });
});

describe("resume / pause", () => {
  it("只有 paused 能恢复，恢复后 rounds=1", () => {
    expect(canResume(goal())).toBe(false);
    const resumed = resumeGoal(goal({ status: "paused", rounds: 7, stalls: 2 }), "b2", 5);
    expect(resumed).toMatchObject({ status: "active", rounds: 1, stalls: 0, boot: "b2", updatedAt: 5 });
    expect(resumed.reason).toBeUndefined();
  });

  it("暂停只作用于 active", () => {
    expect(pauseGoal(goal(), "why").status).toBe("paused");
    expect(pauseGoal(goal({ status: "complete" }), "why").status).toBe("complete");
  });
});

describe("judgeDigestBudget（T208）", () => {
  it("普通目标保留默认 24k 摘要预算，完整提示词不超上限", () => {
    const g = goal({ objective: "让测试全绿" });
    const budget = judgeDigestBudget(g);
    expect(budget).toBeLessThanOrEqual(24_000);
    expect(goalJudgePrompt(g, "d".repeat(budget)).length).toBeLessThanOrEqual(MAX_JUDGE_PROMPT_CHARS);
  });

  it("超长目标（转义后最坏 20k）压缩摘要预算，提示词仍不超 28k（T208）", () => {
    const g = goal({ objective: "&".repeat(MAX_OBJECTIVE) });
    const budget = judgeDigestBudget(g);
    expect(budget).toBeGreaterThanOrEqual(800);
    expect(budget).toBeLessThan(24_000);
    expect(goalJudgePrompt(g, "d".repeat(budget)).length).toBeLessThanOrEqual(MAX_JUDGE_PROMPT_CHARS);
  });
});

describe("buildEvidenceDigest", () => {
  const messages: MessageNode[] = [
    { kind: "user", id: "u1", text: "[[pi-goal]]A goal is now active", ts: 1 },
    {
      kind: "assistant",
      id: "a1",
      ts: 2,
      streaming: false,
      blocks: [{ kind: "text", text: "先跑测试", done: true }],
    },
    {
      kind: "tool",
      id: "t1",
      toolCallId: "c1",
      toolName: "bash",
      args: { command: "npm test" },
      status: "ok",
      output: "8 passed",
      ts: 3,
    },
  ];

  it("跳过目标脚手架，保留助手文本与工具输出", () => {
    const digest = buildEvidenceDigest(messages);
    expect(digest).not.toContain("[[pi-goal]]");
    expect(digest).toContain("先跑测试");
    expect(digest).toContain("tool bash");
    expect(digest).toContain("8 passed");
  });

  it("超出预算时丢最早的消息", () => {
    const digest = buildEvidenceDigest(messages, 60);
    expect(digest).toContain("8 passed");
    expect(digest).not.toContain("先跑测试");
  });

  it("工具长输出保留尾部结论（测试结果 / 退出码，T200）", () => {
    const output = `开始输出\n${"x".repeat(1000)}MIDDLE_MARKER${"y".repeat(3000)}\nTests 123 passed\nexit code 0`;
    const digest = buildEvidenceDigest([
      {
        kind: "tool",
        id: "t2",
        toolCallId: "c2",
        toolName: "bash",
        args: { command: "npm test" },
        status: "ok",
        output,
        ts: 4,
      },
    ]);
    expect(digest).toContain("开始输出");
    expect(digest).toContain("Tests 123 passed");
    expect(digest).toContain("exit code 0");
    expect(digest).toMatch(/\[省略 \d+ 字符\]/);
    // 中段必须真的被丢掉（不能头尾重叠或重复）。
    expect(digest).not.toContain("MIDDLE_MARKER");
    expect(digest).not.toContain("y".repeat(900));
    // 输出部分（含标记）≤ 1200 码点，加上 tool 前缀/参数后仍远小于旧行为。
    expect(Array.from(digest).length).toBeLessThanOrEqual(1300);
  });

  it("工具输出截断边界：1200 保留原文，1201 带省略标记且不超上限（T200）", () => {
    const make = (length: number): MessageNode => ({
      kind: "tool",
      id: "tb",
      toolCallId: "cb",
      toolName: "bash",
      args: {},
      status: "ok",
      output: `H${"y".repeat(length - 2)}T`,
      ts: 6,
    });
    const exact = buildEvidenceDigest([make(1200)]);
    expect(exact).toContain("y".repeat(1198));
    expect(exact).not.toContain("省略");
    const over = buildEvidenceDigest([make(1201)]);
    expect(over).toContain("省略");
    expect(over).not.toContain("y".repeat(1198));
    expect(over).toContain("T");
    expect(Array.from(over).length).toBeLessThanOrEqual(1300);
  });

  it("工具输出已标记截断与代理对不被劈开（T200）", () => {
    const digest = buildEvidenceDigest([
      {
        kind: "tool",
        id: "t4",
        toolCallId: "c4",
        toolName: "bash",
        args: {},
        status: "ok",
        outputTruncated: true,
        output: `\u{1F600}`.repeat(1500),
        ts: 7,
      },
    ]);
    expect(digest).toContain("[output truncated]");
    expect(digest).toContain("省略");
    // 不得留下孤立高代理。
    expect(digest).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(Array.from(digest).length).toBeLessThanOrEqual(1300);
  });

  it("助手段长文本按码点裁剪，不留下孤立高代理（T200）", () => {
    const digest = buildEvidenceDigest([
      {
        kind: "assistant",
        id: "a2",
        ts: 8,
        streaming: false,
        blocks: [{ kind: "text", text: `a${"\u{1F600}".repeat(1250)}`, done: true }],
      },
    ]);
    expect(digest.startsWith("assistant: ")).toBe(true);
    expect(digest.endsWith("…")).toBe(true);
    // 原文 1251 码点 → 裁剪为 1200 码点 + 省略号；不得留下孤立高代理。
    expect(Array.from(digest).length).toBe("assistant: ".length + 1200 + 1);
    expect(digest).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it("工具错误标记与 agentError 进入摘要（T200）", () => {
    const digest = buildEvidenceDigest([
      {
        kind: "tool",
        id: "t3",
        toolCallId: "c3",
        toolName: "edit",
        args: { path: "a.ts" },
        status: "ok",
        isError: true,
        agentError: "permission denied",
        ts: 5,
      },
    ]);
    expect(digest).toContain("tool edit (error)");
    expect(digest).toContain("[error] permission denied");
  });
});

describe("goalSummary", () => {
  it("包含状态与轮次", () => {
    const text = goalSummary(goal({ status: "paused", rounds: 2, maxRounds: 50, reason: "需要 key" }), "zh-CN");
    expect(text).toContain("已暂停");
    expect(text).toContain("2/50");
  });
});
