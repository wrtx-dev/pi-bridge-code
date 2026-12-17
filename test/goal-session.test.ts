/**
 * `/pi-goal` 宿主链路（假 pi + 桩评审）：命令拦截、评审续跑、预算、停顿、CAS。
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PiSession } from "../src/extension/core/session";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import type { GoalState } from "../src/shared/protocol";

const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

/** 轮询等待条件成立。 */
async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

/** 一段可以卡住的评审：测试据此在"评审进行中"做用户操作。 */
function gate() {
  let open: (() => void) | undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const started = { value: false };
  return { opened, started, release: () => open?.() };
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

interface Setup {
  session: PiSession;
  vm: SessionViewModel;
  prompts: () => string[];
}

/** 起一个假 pi 会话；`review` 是评审桩，返回原始文本。 */
async function setup(
  review: (prompt: string, signal?: AbortSignal) => Promise<string>,
  options: {
    maxRounds?: number;
    enabled?: boolean;
    start?: boolean;
    loadGoal?: (file: string | null) => GoalState | null;
    onGoalChanged?: (goal: GoalState | null) => void;
  } = {},
): Promise<Setup> {
  const dir = mkdtempSync(join(tmpdir(), "pi-goal-"));
  const logPath = join(dir, "prompts.jsonl");
  const previous = process.env.FAKE_PI_PROMPT_LOG;
  process.env.FAKE_PI_PROMPT_LOG = logPath;
  const vm = new SessionViewModel("zh-CN");
  const session = new PiSession({
    vm,
    executable: process.execPath,
    cwd: process.cwd(),
    args: [FAKE_PI, "--mode", "rpc", "--no-session"],
    getLocale: () => "zh-CN",
    log: () => undefined,
    logPi: () => undefined,
    report: () => undefined,
    notify: () => undefined,
    onComposerText: () => undefined,
    getDialogTimeoutMs: () => 0,
    getNotifyToast: () => true,
    onLocalNewSession: () => undefined,
    isGoalEnabled: () => options.enabled ?? true,
    getGoalMaxRounds: () => options.maxRounds ?? 50,
    runReview: review,
    ...(options.loadGoal ? { loadGoal: options.loadGoal } : {}),
    ...(options.onGoalChanged ? { onGoalChanged: options.onGoalChanged } : {}),
    bootId: "test-boot",
  });
  if (options.start ?? true) expect(await session.start()).toBe(true);
  cleanups.push(async () => {
    await session.dispose();
    if (previous === undefined) delete process.env.FAKE_PI_PROMPT_LOG;
    else process.env.FAKE_PI_PROMPT_LOG = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const prompts = (): string[] => {
    try {
      return readFileSync(logPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { message?: string }).message ?? "");
    } catch {
      return [];
    }
  };
  return { session, vm, prompts };
}

const goalOf = (vm: SessionViewModel): GoalState | null => vm.getState().goal;

const done = (reason = "测试全绿") => `{"verdict":"done","reason":"${reason}"}`;
const cont = (reason = "还差一个用例") => `{"verdict":"continue","reason":"${reason}"}`;

describe("/pi-goal 宿主链路", () => {
  it("实验性开关默认关闭：命令不执行、不发消息、不建目标", async () => {
    const { session, vm, prompts } = await setup(async () => done(), { enabled: false });
    expect(await session.runLocalCommand("/pi-goal 让测试全绿")).toBe("handled");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(goalOf(vm)).toBeNull();
    expect(prompts()).toEqual([]);
  }, 30_000);

  it("评审后会话仍在运行：不抢发续跑也不扣预算，下一轮 settle 再推进（T197）", async () => {
    const hold = gate();
    let calls = 0;
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) {
        hold.started.value = true;
        await hold.opened;
        return cont("还差一步");
      }
      return done("后续轮已完成");
    });
    expect(await session.runLocalCommand("/pi-goal 完成 Y")).toBe("handled");
    await waitFor(() => hold.started.value);
    vm.setStreaming(true);
    hold.release();
    // 评审返回后会话在跑：保持 active、不扣 rounds/stalls、不发第 2 条 prompt。
    await waitFor(() => vm.getState().run === "running");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(goalOf(vm)).toMatchObject({ status: "active", rounds: 1, stalls: 0 });
    expect(prompts()).toHaveLength(1);
    // 用户这一轮结束后，下一次 settle 重新评审并收尾。
    await session.prompt("继续");
    await waitFor(() => goalOf(vm)?.status === "complete");
    expect(goalOf(vm)?.reason).toBe("后续轮已完成");
  }, 30_000);

  it("评审后会话处于 aborted：按用户中止暂停目标，不自动续跑（T197）", async () => {
    const hold = gate();
    const { session, vm, prompts } = await setup(async () => {
      hold.started.value = true;
      await hold.opened;
      return cont("还差一步");
    });
    expect(await session.runLocalCommand("/pi-goal 完成 Z")).toBe("handled");
    await waitFor(() => hold.started.value);
    vm.applyEvent({ type: "agent_settled", aborted: true });
    hold.release();
    await waitFor(() => goalOf(vm)?.status === "paused");
    expect(goalOf(vm)?.reason).toContain("Stopped by the user");
    expect(prompts()).toHaveLength(1);
    // 断言后保持稳定：不复活、不再发 prompt。
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(goalOf(vm)?.status).toBe("paused");
    expect(prompts()).toHaveLength(1);
  }, 30_000);

  it("评审期间用户插话：陈旧评审结果作废、不重复评审，不双计轮次/停顿（T198）", async () => {
    const hold1 = gate();
    const hold2 = gate();
    let calls = 0;
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) {
        hold1.started.value = true;
        await hold1.opened;
        return cont("陈旧的 continue");
      }
      hold2.started.value = true;
      await hold2.opened;
      return done("新证据已达成");
    });
    expect(await session.runLocalCommand("/pi-goal 完成 W")).toBe("handled");
    await waitFor(() => hold1.started.value);
    // 评审在飞时用户连发两条：两次 settle 不得产生并发/重复评审。
    await session.prompt("先问 A");
    await session.prompt("再问 B");
    await waitFor(() => prompts().length >= 3);
    hold1.release();
    await waitFor(() => hold2.started.value);
    // 第 2 次评审挂起期间，队列单飞下不得再启动第 3 次评审。
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(2);
    hold2.release();
    await waitFor(() => goalOf(vm)?.status === "complete");
    // 陈旧评审（continue）不得计入：rounds 保持 1、stalls 为 0，也没发续跑。
    expect(goalOf(vm)).toMatchObject({ status: "complete", rounds: 1, stalls: 0 });
    expect(prompts().filter((text) => text.startsWith("[[pi-goal]]"))).toHaveLength(1);
  }, 30_000);

  it("评审 continue 后续跑，done 后结束；命令本身不发给 pi", async () => {
    const verdicts = [cont("还差一个用例"), cont("还差文档"), done()];
    const { session, vm, prompts } = await setup(async () => verdicts.shift() ?? done());
    expect(await session.runLocalCommand("/pi-goal 让测试全绿")).toBe("handled");

    await waitFor(() => goalOf(vm)?.status === "complete");
    expect(goalOf(vm)).toMatchObject({ rounds: 3, reason: "测试全绿" });
    // kickoff + 2 次续跑；命令原文没有进 prompt。
    await waitFor(() => prompts().length === 3);
    expect(prompts()[0]).not.toContain("/pi-goal");
    expect(prompts()[0]).toContain("untrusted_objective");
    expect(prompts()[2]).toContain("还差文档");
  }, 30_000);

  it("到 rounds 上限的那一轮评审一次后暂停，不再续跑", async () => {
    let reviews = 0;
    const { session, vm, prompts } = await setup(
      async () => {
        reviews += 1;
        return cont();
      },
      { maxRounds: 1 },
    );
    await session.runLocalCommand("/pi-goal 修 lint");
    // start 与 resume 同为 rounds=1 起算（T196）。
    expect(goalOf(vm)?.rounds).toBe(1);
    await waitFor(() => goalOf(vm)?.status === "paused");
    expect(goalOf(vm)?.reason).toContain("limit of 1");
    expect(reviews).toBe(1);
    expect(prompts()).toHaveLength(1);
  }, 30_000);

  it("预算用尽的那一轮仍会被评审：done 优先于超限（T196）", async () => {
    let reviews = 0;
    const { session, vm, prompts } = await setup(
      async () => {
        reviews += 1;
        return reviews === 1 ? cont("还差最后一步") : done("最后一步完成");
      },
      { maxRounds: 2 },
    );
    await session.runLocalCommand("/pi-goal 完成 X");
    await waitFor(() => goalOf(vm)?.status === "complete");
    expect(goalOf(vm)).toMatchObject({ rounds: 2, reason: "最后一步完成" });
    expect(reviews).toBe(2);
    expect(prompts()).toHaveLength(2);
  }, 30_000);

  it("同一理由连续 3 轮 → 判定没进展并暂停", async () => {
    const { session, vm } = await setup(async () => cont("同一个问题"));
    await session.runLocalCommand("/pi-goal 修 flaky 测试");
    await waitFor(() => goalOf(vm)?.status === "paused");
    expect(goalOf(vm)?.reason).toContain("Not making progress");
    expect(goalOf(vm)?.stalls).toBe(3);
  }, 30_000);

  it("用户插话不再暂停目标（交给评审）", async () => {
    // 第一次评审正常返回，之后把评审挂起：模拟"评审还在跑"，同时避免假 pi
    // 的秒回把 50 轮预算瞬间烧完。
    let calls = 0;
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) return cont("还差一个用例");
      return new Promise<string>(() => undefined);
    });
    await session.runLocalCommand("/pi-goal 重构 decode");
    // 等第一次评审出结果并发出续跑（prompt 2），避免插话落在 kickoff 轮在飞的时间窗。
    await waitFor(() => prompts().length >= 2 && (goalOf(vm)?.rounds ?? 0) >= 2);

    await session.prompt("顺便补一条过期用例");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(goalOf(vm)?.status).toBe("active");
  }, 30_000);

  it("评审期间用户 pause：旧评审结果不得把目标复活（CAS）", async () => {
    const hold = gate();
    const { session, vm, prompts } = await setup(async () => {
      hold.started.value = true;
      await hold.opened;
      return cont();
    });
    await session.runLocalCommand("/pi-goal 改名");
    await waitFor(() => hold.started.value);
    await session.runLocalCommand("/pi-goal pause");
    hold.release();
    await waitFor(() => vm.getState().run === "idle");
    expect(goalOf(vm)?.status).toBe("paused");
    expect(prompts()).toHaveLength(1);
  }, 30_000);

  it("resume 把 rounds 重置为 1，并要求当前是 paused", async () => {
    // 第一次评审正常返回，之后挂起：让续跑停在一个确定的时刻，避免秒回把预算/停顿刷满。
    let calls = 0;
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) return cont("还差一个用例");
      return new Promise<string>(() => undefined);
    });
    await session.runLocalCommand("/pi-goal resume");
    // 没有目标时 resume 只提示，不创建。
    expect(goalOf(vm)).toBeNull();
    await session.runLocalCommand("/pi-goal 修测试");
    // 等第一次评审出结果并发出续跑（prompt 2），避免评审还在飞时 pause/resume 的交错。
    await waitFor(() => prompts().length >= 2 && (goalOf(vm)?.rounds ?? 0) >= 2);
    await session.runLocalCommand("/pi-goal pause");
    const paused = goalOf(vm);
    expect(paused?.status).toBe("paused");
    await session.runLocalCommand("/pi-goal resume");
    // 后面的评审全部挂起，所以 resume 发出的续跑不会再推进一轮；resume 应把 rounds/stalls 重置。
    expect(goalOf(vm)).toMatchObject({ status: "active", rounds: 1, stalls: 0 });
  }, 30_000);

  it("resume 发送失败时回滚为 paused（命令与横幅入口，T143）", async () => {
    // 不启动进程：prompt 会失败，模拟 pi 不在。
    const { session, vm } = await setup(async () => cont(), { start: false });
    expect(await session.runLocalCommand("/pi-goal 让测试全绿")).toBe("failed");
    expect(goalOf(vm)?.status).toBe("paused");
    expect(await session.runLocalCommand("/pi-goal resume")).toBe("failed");
    expect(goalOf(vm)?.status).toBe("paused");
    expect(goalOf(vm)?.reason).toBe("The resume could not be sent");
    // 横幅入口同样不能停在 active
    session.controlGoal("resume");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(goalOf(vm)?.status).toBe("paused");
    expect(goalOf(vm)?.reason).toBe("The resume could not be sent");
  }, 30_000);

  it("运行中点横幅 Resume 被拒，不往当前轮插续跑（T143）", async () => {
    let calls = 0;
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) return cont("还差一个用例");
      return new Promise<string>(() => undefined);
    });
    await session.runLocalCommand("/pi-goal 修测试");
    await waitFor(() => (goalOf(vm)?.rounds ?? 0) >= 1 && prompts().length >= 2);
    await session.runLocalCommand("/pi-goal pause");
    await waitFor(() => goalOf(vm)?.status === "paused");
    const before = prompts().length;
    vm.setStreaming(true);
    session.controlGoal("resume");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(goalOf(vm)?.status).toBe("paused");
    expect(prompts().length).toBe(before);
    vm.setStreaming(false);
  }, 30_000);

  it("aborted 态（Esc 中止后）横幅 Resume 仍可续跑（T143）", async () => {
    const { session, vm, prompts } = await setup(async () => new Promise<string>(() => undefined));
    expect(await session.runLocalCommand("/pi-goal 修测试")).toBe("handled");
    expect(goalOf(vm)?.status).toBe("active");
    await session.runLocalCommand("/pi-goal pause");
    vm.setStreaming(true);
    vm.applyEvent({ type: "agent_settled", aborted: true });
    expect(vm.getState().run).toBe("aborted");
    const before = prompts().length;
    session.controlGoal("resume");
    await waitFor(() => goalOf(vm)?.status === "active");
    // 不只状态变化：续跑 prompt 必须真的发出
    await waitFor(() => prompts().length === before + 1);
  }, 30_000);

  it("跨窗口恢复：loadGoal 返回的旧目标以 paused+reason 展示，不自动续跑（T190）", async () => {
    const stored: GoalState = {
      id: "g-old",
      objective: "旧目标",
      status: "active",
      rounds: 2,
      maxRounds: 50,
      stalls: 0,
      boot: "old-boot",
      updatedAt: 1,
    };
    const changes: Array<GoalState | null> = [];
    const { session, vm } = await setup(async () => cont(), {
      loadGoal: () => stored,
      onGoalChanged: (goal) => changes.push(goal),
    });
    expect(goalOf(vm)?.status).toBe("paused");
    expect(goalOf(vm)?.reason).toContain("Restored after window reload");
    expect(goalOf(vm)?.objective).toBe("旧目标");
    // 持久化回调收到的是 paused 状态（不会把 active 写回去自动续跑）
    expect(changes.some((goal) => goal?.status === "paused")).toBe(true);
    await session.dispose();
  }, 30_000);

  it("暂停与 dispose 会中止在飞评审批（T165）", async () => {
    let signalSeen: AbortSignal | undefined;
    let calls = 0;
    const { session, vm } = await setup(async (_prompt, signal) => {
      calls += 1;
      signalSeen = signal;
      return new Promise<string>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    expect(await session.runLocalCommand("/pi-goal 修测试")).toBe("handled");
    await waitFor(() => signalSeen !== undefined);
    const firstSignal = signalSeen;
    await session.runLocalCommand("/pi-goal pause");
    expect(firstSignal?.aborted).toBe(true);
    expect(goalOf(vm)?.status).toBe("paused");

    // resume 后再 dispose：在飞评审也必须被中止
    await session.runLocalCommand("/pi-goal resume");
    await waitFor(() => calls >= 2 && signalSeen !== firstSignal);
    const secondSignal = signalSeen;
    await session.dispose();
    expect(secondSignal?.aborted).toBe(true);
  }, 30_000);
});
