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
    onGoalChanged?: (goal: GoalState | null, sessionFile: string | null) => void;
    onGoalPaused?: (goal: GoalState) => void;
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
    ...(options.onGoalPaused ? { onGoalPaused: options.onGoalPaused } : {}),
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
    expect(goalOf(vm)?.reason).toContain("用户中止");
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

  it("评审期间用户插话（响应已回、agent_start 未到）：也在陈旧检查内（T198）", async () => {
    const hold = gate();
    let calls = 0;
    const previousDelay = process.env.FAKE_PI_EVENT_DELAY_MS;
    process.env.FAKE_PI_EVENT_DELAY_MS = "120";
    cleanups.push(() => {
      if (previousDelay === undefined) delete process.env.FAKE_PI_EVENT_DELAY_MS;
      else process.env.FAKE_PI_EVENT_DELAY_MS = previousDelay;
    });
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) {
        hold.started.value = true;
        await hold.opened;
        return cont("陈旧的 continue");
      }
      return done("插话后完成");
    });
    expect(await session.runLocalCommand("/pi-goal 完成 V")).toBe("handled");
    await waitFor(() => hold.started.value);
    // 不 await：输入在“已下发”的当即就要作废旧评审，不能等响应或 agent_start。
    const sending = session.prompt("立刻插话");
    hold.release();
    await new Promise((resolve) => setTimeout(resolve, 40));
    // 旧评审已被丢弃：没有续跑、没有扣轮次。
    expect(goalOf(vm)).toMatchObject({ status: "active", rounds: 1, stalls: 0 });
    expect(prompts().filter((text) => text.startsWith("[[pi-goal]]"))).toHaveLength(1);
    await sending;
    await waitFor(() => goalOf(vm)?.status === "complete");
    expect(calls).toBe(2);
    expect(goalOf(vm)).toMatchObject({ status: "complete", rounds: 1, stalls: 0 });
  }, 30_000);

  it("插话下发失败：不误废在飞评审（T198）", async () => {
    const hold = gate();
    let calls = 0;
    const previousReject = process.env.FAKE_PI_REJECT_PROMPT_INDEX;
    process.env.FAKE_PI_REJECT_PROMPT_INDEX = "2";
    cleanups.push(() => {
      if (previousReject === undefined) delete process.env.FAKE_PI_REJECT_PROMPT_INDEX;
      else process.env.FAKE_PI_REJECT_PROMPT_INDEX = previousReject;
    });
    const { session, vm, prompts } = await setup(async () => {
      calls += 1;
      if (calls === 1) {
        hold.started.value = true;
        await hold.opened;
        return cont("还差一步");
      }
      return new Promise<string>(() => undefined);
    });
    expect(await session.runLocalCommand("/pi-goal 完成 U")).toBe("handled");
    await waitFor(() => hold.started.value);
    // 第 2 次 prompt 被 fake pi 拒绝：输入未下发，不应作废在飞评审。
    expect(await session.prompt("会被拒绝的一条")).toBe(false);
    hold.release();
    await waitFor(() => (goalOf(vm)?.rounds ?? 0) >= 2);
    expect(goalOf(vm)?.status).toBe("active");
    // 续跑真的发出去了（第 3 次 prompt 成功）。
    await waitFor(() => prompts().filter((text) => text.startsWith("[[pi-goal]]")).length === 2);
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
    // 续跑轮次与实际发出的轮次一致（start rounds=1 → 第 2、3 轮，T204）。
    expect(prompts()[1]).toContain("Round: 2/50");
    expect(prompts()[2]).toContain("Round: 3/50");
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
    expect(goalOf(vm)?.reason).toContain("已达到 1 轮上限");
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
    expect(goalOf(vm)?.reason).toContain("没有进展");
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
    expect(goalOf(vm)?.reason).toBe("恢复指令发送失败");
    // 横幅入口同样不能停在 active
    session.controlGoal("resume");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(goalOf(vm)?.status).toBe("paused");
    expect(goalOf(vm)?.reason).toBe("恢复指令发送失败");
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
    expect(goalOf(vm)?.reason).toContain("窗口重载后恢复");
    expect(goalOf(vm)?.objective).toBe("旧目标");
    // 持久化回调收到的是 paused 状态（不会把 active 写回去自动续跑）
    expect(changes.some((goal) => goal?.status === "paused")).toBe(true);
    await session.dispose();
  }, 30_000);

  it("换会话后旧目标不串台，新会话持久化目标按 paused 恢复（T199）", async () => {
    const oldGoal: GoalState = {
      id: "g-old",
      objective: "旧目标",
      status: "active",
      rounds: 2,
      maxRounds: 50,
      stalls: 0,
      boot: "old-boot",
      updatedAt: 1,
    };
    const newGoal: GoalState = {
      id: "g-new",
      objective: "新会话目标",
      status: "active",
      rounds: 3,
      maxRounds: 50,
      stalls: 0,
      boot: "old-boot",
      updatedAt: 2,
    };
    const previousFile = process.env.FAKE_PI_SESSION_FILE;
    process.env.FAKE_PI_SESSION_FILE = "/tmp/old-session.jsonl";
    cleanups.push(() => {
      if (previousFile === undefined) delete process.env.FAKE_PI_SESSION_FILE;
      else process.env.FAKE_PI_SESSION_FILE = previousFile;
    });
    const writes: Array<[string | null, string | null]> = [];
    const { session, vm } = await setup(
      async (_prompt, signal) =>
        new Promise<string>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      {
        loadGoal: (file) => {
          if (file === "/tmp/old-session.jsonl") return oldGoal;
          if (file === "/tmp/new-session.jsonl") return newGoal;
          return null;
        },
        onGoalChanged: (goal, sessionFile) => {
          writes.push([sessionFile, goal ? `${goal.objective}:${goal.status}` : null]);
        },
      },
    );
    // 启动时从旧会话文件恢复旧目标（paused）。
    expect(goalOf(vm)?.objective).toBe("旧目标");
    expect(goalOf(vm)?.status).toBe("paused");
    writes.length = 0;
    expect(await session.switchSession("/tmp/new-session.jsonl")).toBe(true);
    // 新目标被恢复且以 paused 展示；旧目标不得跟到新会话。
    expect(goalOf(vm)).toMatchObject({ objective: "新会话目标", status: "paused", rounds: 3 });
    expect(goalOf(vm)?.reason).toContain("窗口重载后恢复");
    // 旧目标不能写到新的 sessionFile key 上；写入均挂在各自文件。
    expect(writes).toContainEqual(["/tmp/new-session.jsonl", "新会话目标:paused"]);
    expect(writes.some(([file, value]) => file === "/tmp/new-session.jsonl" && !value?.startsWith("新会话目标"))).toBe(false);
    // 新会话本身无目标时，切换后必须清空旧目标。
    expect(await session.switchSession("/tmp/third-session.jsonl")).toBe(true);
    expect(goalOf(vm)).toBeNull();
    // fork 同源：先回到旧会话并把目标恢复为 active，再 fork 到无目标的新文件。
    expect(await session.switchSession("/tmp/old-session.jsonl")).toBe(true);
    session.controlGoal("resume");
    await waitFor(() => goalOf(vm)?.status === "active");
    writes.length = 0;
    // 模拟并发 refreshState 先把 VM 身份改成新文件：持久化仍必须写回目标所属旧文件（goalOwnerFile）。
    vm.setIdentity({ ...vm.getState().identity, sessionFile: "/tmp/old-session.jsonl.fork" });
    expect(await session.forkFrom("entry-1")).toBe(true);
    expect(goalOf(vm)).toBeNull();
    // active 目标必须在切会话前以 paused 写回旧 key（时间点：applyState 之前，仍为旧 sessionFile）。
    expect(writes[0]).toEqual(["/tmp/old-session.jsonl", "旧目标:paused"]);
    // fork 出的新文件（old-session.jsonl.fork）不得收到任何目标写入。
    expect(writes.every(([file]) => file === "/tmp/old-session.jsonl")).toBe(true);
  }, 30_000);

  it("切换 RPC 被取消：被暂停的目标恢复 active 并重新推进（T199）", async () => {
    const previousCancel = process.env.FAKE_PI_CANCEL_SWITCH;
    process.env.FAKE_PI_CANCEL_SWITCH = "1";
    cleanups.push(() => {
      if (previousCancel === undefined) delete process.env.FAKE_PI_CANCEL_SWITCH;
      else process.env.FAKE_PI_CANCEL_SWITCH = previousCancel;
    });
    let calls = 0;
    const { session, vm } = await setup(async (_prompt, signal) => {
      calls += 1;
      if (calls === 1) {
        // 第 1 次评审挂起，等切换前的 suspend 中止它；故意用宏任务延迟拒绝，
        // 模拟真实评审子进程在 cancel 响应之后才退出。
        return new Promise<string>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            setTimeout(() => reject(new Error("aborted")), 60);
          });
        });
      }
      return done("取消切换后恢复并达成");
    });
    expect(await session.runLocalCommand("/pi-goal 取消切换测试")).toBe("handled");
    await waitFor(() => calls === 1);
    expect(await session.switchSession("/tmp/cancel-session.jsonl")).toBe(false);
    // 目标不应因一次被取消的切换而停在 paused：恢复 active，并且重新评审直到达成。
    await waitFor(() => goalOf(vm)?.status === "complete");
    expect(goalOf(vm)?.objective).toBe("取消切换测试");
    expect(goalOf(vm)?.reason).toBe("取消切换后恢复并达成");
  }, 30_000);

  it("进程崩溃：目标暂停并回调 onGoalPaused（T202）", async () => {
    const paused: GoalState[] = [];
    const { session, vm } = await setup(async () => new Promise<string>(() => undefined), {
      onGoalPaused: (goal) => paused.push(goal),
    });
    expect(await session.runLocalCommand("/pi-goal 崩溃测试")).toBe("handled");
    expect(goalOf(vm)?.status).toBe("active");
    const pid = session.pid;
    expect(pid).not.toBeNull();
    process.kill(pid ?? 0, "SIGKILL");
    await waitFor(() => goalOf(vm)?.status === "paused");
    expect(goalOf(vm)?.reason).toContain("pi 进程退出");
    expect(paused).toHaveLength(1);
    expect(paused[0]?.objective).toBe("崩溃测试");
  }, 30_000);

  it("自动续跑发送失败：暂停并通知宿主（T202）", async () => {
    const paused: GoalState[] = [];
    const previousReject = process.env.FAKE_PI_REJECT_PROMPT_INDEX;
    process.env.FAKE_PI_REJECT_PROMPT_INDEX = "2";
    cleanups.push(() => {
      if (previousReject === undefined) delete process.env.FAKE_PI_REJECT_PROMPT_INDEX;
      else process.env.FAKE_PI_REJECT_PROMPT_INDEX = previousReject;
    });
    const { session, vm } = await setup(async () => cont("还差一步"), {
      onGoalPaused: (goal) => paused.push(goal),
    });
    expect(await session.runLocalCommand("/pi-goal 续跑失败测试")).toBe("handled");
    await waitFor(() => goalOf(vm)?.status === "paused");
    expect(goalOf(vm)?.reason).toContain("续跑发送失败");
    expect(paused).toHaveLength(1);
    expect(paused[0]?.status).toBe("paused");
  }, 30_000);

  it("goalEnabled 关闭或存档形状非法时不恢复持久化目标（T207）", async () => {
    const stored: GoalState = {
      id: "g-off",
      objective: "旧目标",
      status: "paused",
      rounds: 1,
      maxRounds: 50,
      stalls: 0,
      boot: "old-boot",
      updatedAt: 1,
    };
    const disabled = await setup(async () => cont(), { enabled: false, loadGoal: () => stored });
    expect(goalOf(disabled.vm)).toBeNull();
    await disabled.session.dispose();
    const broken = await setup(async () => cont(), {
      loadGoal: () => ({ ...stored, status: "exhausted" }) as unknown as GoalState,
    });
    expect(goalOf(broken.vm)).toBeNull();
    await broken.session.dispose();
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
