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
  MAX_OBJECTIVE,
  MAX_STALLS,
  objectiveBlock,
  parseGoalArgs,
  parseVerdict,
  pauseGoal,
  resumeGoal,
  sameReason,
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

  it("续跑带上评审理由与下一步", () => {
    const text = goalContinuePrompt(goal(), { verdict: "continue", reason: "测试还红", next_step: "跑 vitest" });
    expect(text).toContain("测试还红");
    expect(text).toContain("Next step: 跑 vitest");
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
});

describe("sameReason", () => {
  it("忽略大小写与空白差异", () => {
    expect(sameReason("Tests fail", "  tests   FAIL ")).toBe(true);
    expect(sameReason("Tests fail", "Lint fails")).toBe(false);
    expect(sameReason(undefined, "x")).toBe(false);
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
});

describe("goalSummary", () => {
  it("包含状态与轮次", () => {
    const text = goalSummary(goal({ status: "paused", rounds: 2, maxRounds: 50, reason: "需要 key" }), "zh-CN");
    expect(text).toContain("已暂停");
    expect(text).toContain("2/50");
  });
});
