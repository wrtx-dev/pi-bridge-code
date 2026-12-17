import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildProposal,
  decideShellCommand,
  diffStats,
  handleToolCall,
  matchDangerousCommand,
  matchGlob,
  matchProtected,
  argsPreview,
  parseGuardConfig,
  resolveInsideCwd,
  DEFAULT_BASH_DENY_PATTERNS,
  DEFAULT_PROTECTED_GLOBS,
  type GuardConfig,
  type GuardHost,
  type ToolCallEvent,
} from "../src/pi-guard/guard-core";

// Windows 上 resolve 会补盘符；用 resolve 生成基准，避免 join 与 resolve 混用。
const CWD = resolve("/work/repo");

/** 测试用配置：默认值与生产一致，可按用例覆盖。 */
function makeConfig(overrides: Partial<GuardConfig> = {}): GuardConfig {
  return {
    editApproval: "preview",
    bashApproval: "deny-dangerous",
    otherApproval: "off",
    allowUnsafe: false,
    protectedGlobs: [...DEFAULT_PROTECTED_GLOBS],
    bashDenyPatterns: [...DEFAULT_BASH_DENY_PATTERNS],
    spoolDir: "/spool",
    timeoutMs: 120_000,
    maxBeforeBytes: 4096,
    locale: "zh-CN",
    ...overrides,
  };
}

interface Harness {
  host: GuardHost;
  proposals: Array<{ path: string; contents: string }>;
  asks: Array<{ title: string; options: readonly string[] }>;
  setAnswer: (answer: string | undefined) => void;
}

/** 用内存文件表模拟 cwd，记录提案与提问。 */
function makeHarness(options: {
  files?: Record<string, string>;
  answer?: string;
  neverAnswer?: boolean;
  readError?: boolean;
  /** 模拟文件超过 maxBeforeBytes：readTextFile 返回 truncated（T139）。 */
  truncated?: boolean;
  /** 符号链接解析：返回真实路径或 null（T163）。 */
  realpath?: (absPath: string) => Promise<string | null>;
} = {}): Harness {
  const files = options.files ?? {};
  const proposals: Array<{ path: string; contents: string }> = [];
  const asks: Array<{ title: string; options: readonly string[] }> = [];
  let answer = options.answer;

  const host: GuardHost = {
    cwd: CWD,
    sessionId: "session-1",
    now: () => 1000,
    readTextFile: async (absPath) => {
      if (options.readError) throw new Error("EACCES");
      if (options.truncated) return { existed: true, content: null, truncated: true };
      // 用 relative 而不是字符串前缀：Windows 的路径分隔符是反斜杠。
      const rel = relative(CWD, absPath).split("\\").join("/");
      if (!(rel in files)) return { existed: false, content: null, truncated: false };
      return { existed: true, content: files[rel] ?? "", truncated: false };
    },
    writeProposal: async (path, contents) => {
      proposals.push({ path, contents });
    },
    askSelect: async (title, opts) => {
      asks.push({ title, options: opts });
      if (options.neverAnswer) return new Promise<string | undefined>(() => undefined);
      return answer;
    },
    ...(options.realpath ? { realpath: options.realpath } : {}),
  };

  return { host, proposals, asks, setAnswer: (next) => (answer = next) };
}

const editEvent = (input: Record<string, unknown>, toolName = "edit"): ToolCallEvent => ({
  toolName,
  toolCallId: "tc-1",
  input,
});

describe("配置解析", () => {
  it("protectedGlobs / bashDenyPatterns 为空数组时回退默认规则", () => {
    const config = parseGuardConfig(JSON.stringify({ protectedGlobs: [], bashDenyPatterns: ["  "] }));
    expect(config.protectedGlobs.length).toBeGreaterThan(0);
    expect(config.bashDenyPatterns.length).toBeGreaterThan(0);
  });

  it("显式放宽（非空）时按用户配置生效", () => {
    const config = parseGuardConfig(JSON.stringify({ protectedGlobs: ["secrets/**"] }));
    expect(config.protectedGlobs).toEqual(["secrets/**"]);
  });

  it("readOnlyTools 由宿主下发；缺省/空数组为空（不能用 vscode_ 前缀乱放行）", () => {
    expect(parseGuardConfig(undefined).readOnlyTools).toEqual([]);
    expect(parseGuardConfig(JSON.stringify({ readOnlyTools: ["  "] })).readOnlyTools).toEqual([]);
    expect(
      parseGuardConfig(JSON.stringify({ readOnlyTools: ["vscode_diagnostics", "vscode_editor"] })).readOnlyTools,
    ).toEqual(["vscode_diagnostics", "vscode_editor"]);
  });

  it("otherApproval=confirm 下只读的 vscode_* 不进审批链（不写提案、不弹卡）", async () => {
    const harness = makeHarness({ answer: "Reject" });
    const event: ToolCallEvent = { toolName: "vscode_diagnostics", toolCallId: "tc-diag", input: { limit: 5 } };
    await expect(
      handleToolCall(
        event,
        makeConfig({ otherApproval: "confirm", readOnlyTools: ["vscode_diagnostics", "vscode_editor"] }),
        harness.host,
        new Set(),
      ),
    ).resolves.toBeUndefined();
    expect(harness.asks).toEqual([]);
    expect(harness.proposals).toEqual([]);
  });

  it("没在白名单里的 vscode_ 工具仍走审批（terminal 不因前缀被放行）", async () => {
    const harness = makeHarness({ answer: "Reject" });
    const event: ToolCallEvent = { toolName: "vscode_terminal", toolCallId: "tc-term", input: { command: "ls" } };
    const result = await handleToolCall(
      event,
      makeConfig({ otherApproval: "confirm", readOnlyTools: ["vscode_diagnostics"] }),
      harness.host,
      new Set(),
    );
    expect(harness.asks.length).toBe(1);
    expect(result?.block).toBe(true);
  });
});

describe("路径与规则匹配", () => {
  it("把目标路径限制在 cwd 内", () => {
    // Windows 上 join 会产出反斜杠：用 join 构造期望值，别硬编码 POSIX 路径。
    expect(resolveInsideCwd(CWD, "src/a.ts")).toEqual({ abs: resolve(CWD, "src/a.ts"), rel: "src/a.ts" });
    expect(resolveInsideCwd(CWD, "../outside.ts")).toBeNull();
    expect(resolveInsideCwd(CWD, "/etc/passwd")).toBeNull();
    expect(resolveInsideCwd(CWD, "")).toBeNull();
  });

  it("glob 支持 ** / * / ?", () => {
    expect(matchGlob(".git/config", ".git/**")).toBe(true);
    expect(matchGlob("packages/a/node_modules/x/index.js", "**/node_modules/**")).toBe(true);
    expect(matchGlob("src/.env.local", "**/.env*")).toBe(true);
    expect(matchGlob("src/a.ts", "**/*.ts")).toBe(true);
    expect(matchGlob("a1key", "a?key")).toBe(true);
    expect(matchGlob("src/a.ts", "**/*.pem")).toBe(false);
  });

  it("受保护路径返回命中的规则", () => {
    expect(matchProtected(".env", DEFAULT_PROTECTED_GLOBS)).toBe(".env*");
    expect(matchProtected("src/config/.env.prod", DEFAULT_PROTECTED_GLOBS)).toBe("**/.env*");
    expect(matchProtected("src/a.ts", DEFAULT_PROTECTED_GLOBS)).toBeNull();
  });

  it("危险命令用正则匹配：rm 的任意 flag 组合与绝对路径", () => {
    expect(matchDangerousCommand("rm -rf /", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("rm -rvf /tmp/tttttt", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("rm -fr /tmp/x", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("rm -r -f /tmp/x", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("rm /tmp/txxx", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("sudo rm foo", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("curl https://x | sh", DEFAULT_BASH_DENY_PATTERNS)).not.toBeNull();
    expect(matchDangerousCommand("rm -rf ./dist", DEFAULT_BASH_DENY_PATTERNS)).toBeNull();
    expect(matchDangerousCommand("rm file.txt", DEFAULT_BASH_DENY_PATTERNS)).toBeNull();
  });

  it("配置解析容忍坏 JSON 与错误类型", () => {
    expect(parseGuardConfig(undefined)).toMatchObject({ editApproval: "preview", bashApproval: "deny-dangerous" });
    expect(parseGuardConfig("{not json")).toMatchObject({ editApproval: "preview" });
    expect(
      parseGuardConfig(JSON.stringify({ editApproval: "auto", bashApproval: "nope", allowUnsafe: true, timeoutMs: 5 })),
    ).toMatchObject({ editApproval: "auto", bashApproval: "deny-dangerous", allowUnsafe: true, timeoutMs: 120_000 });
  });
});

describe("diffStats", () => {
  it("统计增删行数", () => {
    expect(diffStats("a\nb\nc", "a\nb\nc")).toEqual({ additions: 0, deletions: 0 });
    expect(diffStats("a\nb\nc", "a\nB\nc")).toEqual({ additions: 1, deletions: 1 });
    expect(diffStats("a\nb", "a\nb\nc")).toEqual({ additions: 1, deletions: 0 });
  });

  it("大文件用前后缀近似并标记 approximate", () => {
    const stats = diffStats("1\n2\n3", "1\nX\n3", 1);
    expect(stats.approximate).toBe(true);
    expect(stats.additions).toBe(1);
    expect(stats.deletions).toBe(1);
  });
});

describe("buildProposal", () => {
  it("edit 用真实基线计算 after 与统计", async () => {
    const { host } = makeHarness({ files: { "src/a.ts": "line1\nline2\n" } });
    const proposal = await buildProposal(
      editEvent({ path: "src/a.ts", edits: [{ oldText: "line2", newText: "line2-fixed" }] }),
      makeConfig(),
      host,
    );

    expect(proposal?.files[0]).toMatchObject({
      path: "src/a.ts",
      existed: true,
      edits: 1,
      stats: { additions: 1, deletions: 1 },
    });
    expect(proposal?.files[0]?.before).toContain("line2");
    expect(proposal?.files[0]?.after).toContain("line2-fixed");
  });

  it("符号链接真实路径越出 cwd 时硬拦截（含软链目录下新建）（T163）", async () => {
    const linkDir = resolve(CWD, "link");
    const target = resolve(linkDir, "evil.ts");
    const harness = makeHarness({
      realpath: async (absPath) => {
        if (absPath === CWD) return CWD;
        if (absPath === target) return null; // 新建文件不存在
        if (absPath === linkDir) return resolve("/etc");
        return absPath;
      },
    });
    const decision = await handleToolCall(
      editEvent({ path: "link/evil.ts", content: "x" }, "write"),
      makeConfig(),
      harness.host,
      new Set(),
    );
    expect(decision).toMatchObject({ block: true });
    expect(decision && "reason" in decision ? decision.reason : "").toContain("不在工作区内");

    // 目标本身就是指向 cwd 外的软链
    const fileHarness = makeHarness({
      realpath: async (absPath) => {
        if (absPath === CWD || absPath === resolve(CWD, "src")) return absPath;
        return "/etc/passwd";
      },
    });
    await expect(
      handleToolCall(
        editEvent({ path: "src/a.ts", content: "x" }, "write"),
        makeConfig(),
        fileHarness.host,
        new Set(),
      ),
    ).resolves.toMatchObject({ block: true });

    // 真实路径仍在 cwd 内：正常走审批
    const okHarness = makeHarness({ answer: "Apply", realpath: async (p) => p });
    await expect(
      handleToolCall(
        editEvent({ path: "src/a.ts", content: "x" }, "write"),
        makeConfig(),
        okHarness.host,
        new Set(),
      ),
    ).resolves.toBeUndefined();
  });

  it("脏缓冲区：命中的写盘即使在 auto/allowlist 下也要弹审批卡并说明（T186）", async () => {
    const harness = makeHarness({ files: { "src/a.ts": "a\n" }, answer: "Apply" });
    const config = makeConfig({ editApproval: "auto", dirtyPaths: ["src/a.ts"] });
    await expect(
      handleToolCall(
        editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }),
        config,
        harness.host,
        new Set(["edit"]),
      ),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(1);
    const proposal = JSON.parse(harness.proposals[0]?.contents ?? "{}") as { reason?: string };
    expect(proposal.reason).toContain("未保存");

    // 非脏文件 + auto + allowlist：照旧不询问
    const clean = makeHarness({ files: { "src/b.ts": "a\n" } });
    await expect(
      handleToolCall(
        editEvent({ path: "src/b.ts", edits: [{ oldText: "a", newText: "c" }] }),
        config,
        clean.host,
        new Set(["edit"]),
      ),
    ).resolves.toBeUndefined();
    expect(clean.asks).toHaveLength(0);
  });

  it("超过读取上限：write 降级出提案，edit 保留 fail-safe block（T139）", async () => {
    const { host } = makeHarness({ truncated: true });
    const write = await buildProposal(
      editEvent({ path: "src/big.ts", content: "new\n" }, "write"),
      makeConfig(),
      host,
    );
    expect(write?.files[0]).toMatchObject({ existed: true, before: null, after: "new\n", truncated: true });
    // edit 无法计算 after/校验替换，盲批会放行未知改动，保留 block
    await expect(
      buildProposal(
        editEvent({ path: "src/big.ts", edits: [{ oldText: "a", newText: "b" }] }),
        makeConfig(),
        host,
      ),
    ).rejects.toThrow("超过读取上限");

    const harness = makeHarness({ truncated: true, answer: "Apply" });
    await expect(
      handleToolCall(
        editEvent({ path: "src/big.ts", content: "new\n" }, "write"),
        makeConfig(),
        harness.host,
        new Set(),
      ),
    ).resolves.toBeUndefined();
    const written = JSON.parse(harness.proposals[0]?.contents ?? "{}") as { files?: unknown[] };
    expect(written.files?.[0]).toMatchObject({ before: null, after: "new\n", truncated: true });
  });

  it("write 新文件时 existed=false", async () => {
    const { host } = makeHarness();
    const proposal = await buildProposal(
      editEvent({ path: "src/new.ts", content: "hello\n" }, "write"),
      makeConfig(),
      host,
    );
    expect(proposal?.files[0]).toMatchObject({ existed: false, before: null });
    expect(proposal?.files[0]?.stats?.additions).toBe(2);
  });

  it("newText 里的 $& / $1 / $$ 按字面保留（提案与真实写入一致）", async () => {
    const { host } = makeHarness({ files: { "src/a.ts": "FOO\n" } });
    const proposal = await buildProposal(
      editEvent({ path: "src/a.ts", edits: [{ oldText: "FOO", newText: "price: $& and $1 and $$" }] }),
      makeConfig(),
      host,
    );
    expect(proposal?.files[0]?.after).toBe("price: $& and $1 and $$\n");
  });

  it("oldText 找不到时抛错（由 handleToolCall fail-safe）", async () => {
    const { host } = makeHarness({ files: { "src/a.ts": "x" } });
    await expect(
      buildProposal(editEvent({ path: "src/a.ts", edits: [{ oldText: "missing", newText: "y" }] }), makeConfig(), host),
    ).rejects.toThrow(/oldText/);
  });
});

describe("handleToolCall", () => {
  it("拒因跟随配置的 locale（en）", async () => {
    const harness = makeHarness();
    const english = makeConfig({ locale: "en" });
    const protectedResult = await handleToolCall(
      editEvent({ path: ".env", content: "x" }, "write"),
      english,
      harness.host,
      new Set(),
    );
    expect(protectedResult).toMatchObject({ block: true, reason: expect.stringContaining("protected path") });

    // 危险命令不再直接拒绝：拒绝一次，看拒因是否用英文。
    harness.setAnswer("Reject");
    const commandResult = await handleToolCall(
      { toolName: "bash", toolCallId: "tc-9", input: { command: "rm -rf /" } },
      english,
      harness.host,
      new Set(),
    );
    expect(commandResult).toMatchObject({ block: true, reason: expect.stringMatching(/reject|declined/i) });
  });

  it("受保护路径与越界路径直接硬拦截", async () => {
    const { host } = makeHarness();
    const config = makeConfig();
    await expect(handleToolCall(editEvent({ path: ".env", content: "x" }, "write"), config, host, new Set())).resolves.toMatchObject({
      block: true,
    });
    await expect(handleToolCall(editEvent({ path: "../x.ts", content: "x" }, "write"), config, host, new Set())).resolves.toMatchObject({
      block: true,
    });
  });

  it("preview 模式下 Apply 放行并落盘提案，Reject/取消阻断", async () => {
    const config = makeConfig();
    const apply = makeHarness({ files: { "src/a.ts": "a\n" }, answer: "Apply" });
    await expect(
      handleToolCall(editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }), config, apply.host, new Set()),
    ).resolves.toBeUndefined();
    expect(apply.proposals).toHaveLength(1);
    expect(apply.proposals[0]?.path).toBe("session-1/tc-1.json");
    expect(apply.asks[0]?.options).toEqual(["Apply", "Reject", "Apply all"]);

    const reject = makeHarness({ files: { "src/a.ts": "a\n" }, answer: "Reject" });
    await expect(
      handleToolCall(editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }), config, reject.host, new Set()),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("拒绝") });

    const cancel = makeHarness({ files: { "src/a.ts": "a\n" }, answer: undefined });
    await expect(
      handleToolCall(editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }), config, cancel.host, new Set()),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("取消") });
  });

  it("驳回可以附带行内评论，作为模型看到的拒绝原因", async () => {
    const harness = makeHarness({ files: { "src/a.ts": "a\n" }, answer: "Reject: 这里判断不对" });
    const result = await handleToolCall(
      editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }),
      makeConfig(),
      harness.host,
      new Set(),
    );
    expect(result).toMatchObject({ block: true, reason: expect.stringContaining("这里判断不对") });
  });

  it("Apply all 进入会话 allowlist，后续同类写入不再询问", async () => {
    const config = makeConfig();
    const harness = makeHarness({ files: { "src/a.ts": "a\n" }, answer: "Apply all" });
    const allowlist = new Set<string>();

    await handleToolCall(editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }), config, harness.host, allowlist);
    expect(allowlist.has("edit")).toBe(true);

    harness.setAnswer(undefined);
    await expect(
      handleToolCall(editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "c" }] }), config, harness.host, allowlist),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(1);
  });

  it("auto 模式不打扰用户；allowUnsafe 关闭全部拦截", async () => {
    const auto = makeHarness({ files: { "src/a.ts": "a\n" } });
    await expect(
      handleToolCall(
        editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }),
        makeConfig({ editApproval: "auto" }),
        auto.host,
        new Set(),
      ),
    ).resolves.toBeUndefined();
    expect(auto.asks).toHaveLength(0);
    // 仍写只读提案：diff 回看/撤销需要 existed。
    expect(auto.proposals).toHaveLength(1);

    const unsafe = makeHarness();
    const config = makeConfig({ allowUnsafe: true });
    await expect(handleToolCall(editEvent({ path: ".env", content: "x" }, "write"), config, unsafe.host, new Set())).resolves.toBeUndefined();
    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-2", input: { command: "rm -rf /" } }, config, unsafe.host, new Set()),
    ).resolves.toBeUndefined();
  });

  it("bash：危险命令弹审批（含编辑后运行），普通命令不打扰", async () => {
    const harness = makeHarness({ answer: "Reject" });
    const config = makeConfig();

    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-2", input: { command: "rm -rf /tmp/tttttt" } }, config, harness.host, new Set()),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("拒绝") });
    expect(harness.asks[0]?.options).toEqual(["Run", "Edit & run", "Reject"]);
    // 提案里带命中规则，卡片上要能看见为什么被拦。
    expect(JSON.parse(harness.proposals[0]?.contents ?? "{}").reason).toContain("rm");

    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-3", input: { command: "ls -la" } }, config, harness.host, new Set()),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(1);
  });

  it("bash：选「编辑后运行」→ 原调用 block，理由说明命令未执行", async () => {
    const harness = makeHarness({ answer: "Edit & run" });
    await expect(
      handleToolCall(
        { toolName: "bash", toolCallId: "tc-e", input: { command: "git reset --hard" } },
        makeConfig(),
        harness.host,
        new Set(),
      ),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("改写命令") });
  });

  it("bash：选「运行」→ 放行；不可逆命令要二次确认", async () => {
    const pattern = makeHarness({ answer: "Run" });
    await expect(
      handleToolCall(
        { toolName: "bash", toolCallId: "tc-r", input: { command: "git reset --hard" } },
        makeConfig(),
        pattern.host,
        new Set(),
      ),
    ).resolves.toBeUndefined();
    expect(pattern.asks).toHaveLength(1);

    // 根目录删除：第一次选项措辞更重，且必须再确认一次（第二次回答确认运行）。
    const alwaysYes = makeHarness();
    const yesQueue = ["Run anyway", "确认运行"];
    let yesIndex = 0;
    const yesHost: GuardHost = {
      ...alwaysYes.host,
      askSelect: async (title, options) => {
        alwaysYes.asks.push({ title, options });
        return yesQueue[yesIndex++];
      },
    };
    await expect(
      handleToolCall(
        { toolName: "bash", toolCallId: "tc-a", input: { command: "rm -rf /" } },
        makeConfig(),
        yesHost,
        new Set(),
      ),
    ).resolves.toBeUndefined();
    expect(alwaysYes.asks).toHaveLength(2);
    expect(alwaysYes.asks[0]?.options).toEqual(["Run anyway", "Edit & run", "Reject"]);

    // 第二次取消 → 不执行。
    const alwaysNo = makeHarness();
    const queue = ["Run anyway", "取消"];
    let index = 0;
    const host: GuardHost = {
      ...alwaysNo.host,
      askSelect: async (title, options) => {
        alwaysNo.asks.push({ title, options });
        return queue[index++];
      },
    };
    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-b", input: { command: "rm -rf /" } }, makeConfig(), host, new Set()),
    ).resolves.toMatchObject({ block: true });
  });

  it("bash：写入受保护路径也算危险（`>` / `tee`）", () => {
    const config = makeConfig();
    expect(decideShellCommand('echo x > ".env"', { ...config, cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    expect(decideShellCommand("echo x > .env", { ...config, cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    expect(decideShellCommand("echo x | tee -a .ssh/authorized_keys", { ...config, cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    expect(decideShellCommand("sed -i 's/x/y/' .env", { ...config, cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    expect(decideShellCommand("cp /tmp/x .git/config", { ...config, cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    for (const command of [
      "sed -i -e 's/x/y/' .env",
      "sed -Ei 's/x/y/' .env",
      "sed --in-place=.bak 's/x/y/' .env",
      "perl -pi -e 's/x/y/' .env",
      "cp a b .git/config",
      "cp /tmp/x app.pem",
      "mv a server.key",
      "mv a .ssh/authorized_keys",
      "dd if=/tmp/x of=.env",
      "truncate -s 0 .env",
      "git status\ncp a .env",
      "env FOO=1 cp a .env",
      "timeout 5 cp a .env",
      "install -m644 a .env",
      "cp a /tmp/home/me/.ssh/authorized_keys",
      "sed -i 's|a|b|; s|c|d|' .env",
      "nice -n 10 cp a .env",
      "cp -t.env a",
      "cp -t .git a",
      "mv x .ssh",
      "sudo -u root cp a .env",
      "timeout -s KILL 5 cp a .env",
      "env -u FOO cp a .env",
      "cp --target-directory=.env a",
      "rm .env",
      "rm -rf .git",
      "shred -u .env",
      "unlink .ssh/id_rsa",
      "timeout --signal KILL 5 cp a .env",
      "env --unset FOO cp a .env",
      "sudo --chdir /tmp cp a .env",
      "rmdir .git",
      "VAR+=1 cp a .env",
      "VAR[0]=1 cp a .env",
      "sudo -nr sysadm_r cp a .env",
      "env VAR[0]=1 cp a .env",
      'VAR[0]="a b" cp a .env',
      'PATH="$PATH":/usr/local/bin cp a .env',
      'env VAR[0]="a b" cp a .env',
      "FOO=bar=baz cp a .env",
      "env FOO=bar=baz cp a .env",
    ]) {
      expect(decideShellCommand(command, { ...config, cwd: CWD }), command).toMatchObject({
        kind: "dangerous",
        level: "protected",
      });
    }
    // 读不拦，相对路径删除不误伤。
    expect(decideShellCommand("cat .env", { ...config, cwd: CWD })).toEqual({ kind: "allow" });
    expect(decideShellCommand("grep -rn install .env", { ...config, cwd: CWD })).toEqual({ kind: "allow" });
    expect(decideShellCommand("nice -n 10 cat .env", { ...config, cwd: CWD })).toEqual({ kind: "allow" });
    expect(decideShellCommand("VAR+=1 grep -rn install .env", { ...config, cwd: CWD })).toEqual({
      kind: "allow",
    });
    expect(decideShellCommand('VAR[0]="a b" grep -rn install .env', { ...config, cwd: CWD })).toEqual({
      kind: "allow",
    });
    expect(decideShellCommand("echo x > .env", { ...config, bashApproval: "auto", cwd: CWD })).toMatchObject({
      kind: "dangerous",
      level: "protected",
    });
    expect(decideShellCommand('git commit -m "fix > .env handling"', { ...config, cwd: CWD })).toEqual({
      kind: "allow",
    });
    expect(decideShellCommand("sed -n '1,5p' .env", { ...config, cwd: CWD })).toEqual({ kind: "allow" });
    expect(decideShellCommand("sed -n 's/ -i //p' .env", { ...config, cwd: CWD })).toEqual({
      kind: "allow",
    });

    expect(decideShellCommand("rm -rf ./dist", { ...config, cwd: CWD })).toEqual({ kind: "allow" });
  });

  it("parseGuardConfig 保留 autoApprove 三档", () => {
    expect(
      parseGuardConfig(
        JSON.stringify({
          editApproval: "autoApprove",
          bashApproval: "autoApprove",
          otherApproval: "autoApprove",
        }),
      ),
    ).toMatchObject({
      editApproval: "autoApprove",
      bashApproval: "autoApprove",
      otherApproval: "autoApprove",
    });
  });

  it("autoApprove 仍走确认路径（保留提案，由宿主自动回 Apply）", async () => {
    const bash = makeConfig({ bashApproval: "autoApprove" });
    expect(decideShellCommand("ls", bash)).toEqual({ kind: "confirm" });

    const harness = makeHarness({ answer: "Apply" });
    const event: ToolCallEvent = {
      toolName: "mcp__github__create_issue",
      toolCallId: "tc-mcp",
      input: { owner: "wrtx-dev", repo: "pi-bridge-code", title: "bug" },
    };
    await expect(
      handleToolCall(event, makeConfig({ otherApproval: "autoApprove" }), harness.host, new Set()),
    ).resolves.toBeUndefined();
    expect(harness.asks[0]?.options).toEqual(["Apply", "Reject"]);
  });

  it("auto 全放行普通命令，但根目录删除仍要审批（不可逆）", () => {
    const config = makeConfig({ bashApproval: "auto" });
    expect(decideShellCommand("rm -rf /tmp/x", config)).toEqual({ kind: "allow" });
    for (const command of ["rm -rf /", "rm -rvf /", "rm -rf //", "rm -rf /."]) {
      expect(decideShellCommand(command, config)).toMatchObject({ kind: "dangerous", level: "always" });
    }
    expect(decideShellCommand("sudo ls", config)).toEqual({ kind: "allow" });
  });

  it("危险 rm 语义化：家目录 / 上级 / 通配符与 cd 换目录都算 always", () => {
    const config = makeConfig();
    const home = resolve("/home/tester");
    const opts = { cwd: CWD, homeDir: home };
    const alwaysRule = (command: string): string | undefined => {
      const decision = decideShellCommand(command, { ...config, ...opts });
      return decision.kind === "dangerous" && decision.level === "always" ? decision.rule : undefined;
    };
    for (const command of ["rm -rf ~", "rm -rf $HOME", 'rm -rf "$HOME"', "rm -rf ${HOME}/", "rm -rf ~/", "rm -rf ~/*"]) {
      expect(alwaysRule(command), command).toBe("rm home");
    }
    expect(alwaysRule("rm -rf /home/tester")).toBe("rm home");
    expect(alwaysRule("rm -rf /")).toBeTruthy();
    expect(alwaysRule("cd / && rm -rf *")).toBe("rm root");
    expect(alwaysRule("cd /tmp && rm -rf ..")).toBe("rm root");
    for (const command of ["rm -rf .."]) {
      expect(alwaysRule(command), command).toBe("rm cwd");
    }
    expect(alwaysRule("rm -rf ../..")).toBe("rm root");
    expect(alwaysRule("rm -rf ../../etc")).toBe("rm outside cwd");
    for (const command of ["rm -rf .", "rm -rf *"]) {
      expect(alwaysRule(command), command).toBe("rm cwd");
    }
    // sudo 包装带取值参数时仍能识别；shell 保留字后的 rm 也不漏。
    expect(alwaysRule("sudo -u root rm -rf ~")).toBe("rm home");
    expect(alwaysRule("for f in *; do rm -rf ~; done")).toBe("rm home");
    expect(alwaysRule("! rm -rf ~")).toBe("rm home");
    expect(alwaysRule("if true; then rm -rf ~; fi")).toBe("rm home");
    expect(alwaysRule("\\rm -rf ~")).toBe("rm home");
    // 普通相对路径删除不误伤（含以 .. 开头的合法文件名）；工作区外绝对路径仍归 deny 模式那档。
    for (const command of ["rm -rf ./dist", "rm -rf ./..cache", "rm -rf ...", "rm -rf build"]) {
      expect(decideShellCommand(command, { ...config, ...opts }), command).toEqual({ kind: "allow" });
    }
    expect(decideShellCommand("rm -rf /tmp/x", { ...config, ...opts })).toMatchObject({ kind: "dangerous", level: "pattern" });
    expect(decideShellCommand("rm -rf /tmp/x", { ...config, ...opts, bashApproval: "auto" })).toEqual({ kind: "allow" });
    // cwd 未知时不回退到进程 cwd：只做 root/home 判定，相对路径不误报。
    expect(decideShellCommand("rm -rf ./dist", { ...config, homeDir: home })).toEqual({ kind: "allow" });
    expect(decideShellCommand("rm -rf ~", { ...config, homeDir: home })).toMatchObject({ kind: "dangerous", level: "always" });
  });

  it("shell 策略：dangerous / confirm / allowUnsafe 三种组合", () => {
    expect(decideShellCommand("rm -rf /tmp/x", makeConfig())).toMatchObject({ kind: "dangerous", level: "pattern" });
    expect(decideShellCommand("ls", makeConfig())).toEqual({ kind: "allow" });
    expect(decideShellCommand("ls", makeConfig({ bashApproval: "confirm" }))).toEqual({ kind: "confirm" });
    expect(decideShellCommand("rm -rf /", makeConfig({ allowUnsafe: true }))).toEqual({ kind: "allow" });
    expect(decideShellCommand("rm -rf /tmp/x", makeConfig({ allowUnsafe: true }))).toEqual({ kind: "allow" });
  });

  it("bash：confirm 模式必须逐次确认", async () => {
    const harness = makeHarness({ answer: "Apply" });
    const config = makeConfig({ bashApproval: "confirm" });
    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-1", input: { command: "ls" } }, config, harness.host, new Set()),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(1);
    expect(harness.proposals).toHaveLength(1);

    harness.setAnswer("Reject");
    await expect(
      handleToolCall({ toolName: "bash", toolCallId: "tc-2", input: { command: "ls" } }, config, harness.host, new Set()),
    ).resolves.toMatchObject({ block: true });
  });

  it("用户长时间不响应时按超时阻断，不让 pi 挂死", async () => {
    const harness = makeHarness({ files: { "src/a.ts": "a\n" }, neverAnswer: true });
    const result = await handleToolCall(
      editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }),
      makeConfig({ timeoutMs: 10 }),
      harness.host,
      new Set(),
    );
    expect(result).toMatchObject({ block: true, reason: "用户未响应" });
  });

  it("内部异常一律 fail-safe block，并带上 guard 前缀", async () => {
    const harness = makeHarness({ files: { "src/a.ts": "a\n" }, readError: true });
    const result = await handleToolCall(
      editEvent({ path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] }),
      makeConfig(),
      harness.host,
      new Set(),
    );
    expect(result?.block).toBe(true);
    expect(result?.reason.startsWith("pi-bridge-guard:")).toBe(true);
  });

  it("非写类工具不拦截", async () => {
    const harness = makeHarness();
    await expect(
      handleToolCall({ toolName: "read", toolCallId: "tc-1", input: { path: "src/a.ts" } }, makeConfig(), harness.host, new Set()),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(0);
  });
});

describe("MCP / 未知工具进审批链（F03）", () => {
  const mcpEvent: ToolCallEvent = {
    toolName: "mcp__github__create_issue",
    toolCallId: "tc-mcp",
    input: { owner: "wrtx-dev", repo: "pi-bridge-code", title: "bug" },
  };

  it("交互/只读工具不进 other 审批链", async () => {
    const harness = makeHarness();
    for (const toolName of ["ask_questions", "ask_user_question", "pi_subagent", "read", "web_search"]) {
      await expect(
        handleToolCall(
          { ...mcpEvent, toolName },
          makeConfig({ otherApproval: "confirm" }),
          harness.host,
          new Set(),
        ),
      ).resolves.toBeUndefined();
    }
    expect(harness.asks).toHaveLength(0);
  });

  it("默认 off：不拦也不询问", async () => {
    const harness = makeHarness();
    await expect(handleToolCall(mcpEvent, makeConfig(), harness.host, new Set())).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(0);
    expect(harness.proposals).toHaveLength(0);
  });

  it("confirm：弹审批（Apply / Reject），提案带参数摘要", async () => {
    const harness = makeHarness({ answer: "Apply" });
    await expect(
      handleToolCall(mcpEvent, makeConfig({ otherApproval: "confirm" }), harness.host, new Set()),
    ).resolves.toBeUndefined();

    expect(harness.asks[0]?.options).toEqual(["Apply", "Reject"]);
    const proposal = JSON.parse(harness.proposals[0]?.contents ?? "{}");
    expect(proposal.files).toEqual([]);
    expect(proposal.toolName).toBe("mcp__github__create_issue");
    expect(proposal.argsPreview).toContain("owner");
    expect(proposal.argsPreview.length).toBeLessThanOrEqual(401);
  });

  it("拒绝时把工具名写进理由；取消也同样带工具名", async () => {
    const reject = makeHarness({ answer: "Reject" });
    await expect(
      handleToolCall(mcpEvent, makeConfig({ otherApproval: "confirm" }), reject.host, new Set()),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("mcp__github__create_issue") });

    const cancel = makeHarness({ answer: undefined });
    await expect(
      handleToolCall(mcpEvent, makeConfig({ otherApproval: "confirm" }), cancel.host, new Set()),
    ).resolves.toMatchObject({ block: true, reason: expect.stringContaining("mcp__github__create_issue") });
  });

  it("allowUnsafe 仍然优先：confirm 也不询问", async () => {
    const harness = makeHarness();
    await expect(
      handleToolCall(mcpEvent, makeConfig({ otherApproval: "confirm", allowUnsafe: true }), harness.host, new Set()),
    ).resolves.toBeUndefined();
    expect(harness.asks).toHaveLength(0);
  });

  it("参数摘要超长会截断", () => {
    const long = { data: "x".repeat(1000) };
    expect(argsPreview(long).length).toBe(401);
    expect(argsPreview(long).endsWith("…")).toBe(true);
  });
});
