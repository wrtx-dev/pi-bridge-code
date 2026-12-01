/**
 * guard 的决策核心：纯逻辑 + 端口注入，便于直接单测（不依赖 pi 运行时）。
 *
 * 行为契约见 docs/rpc-adapter.md §4：
 * - 硬拦截（路径越界、受保护 glob、危险 shell）优先于一切审批模式
 * - 写入默认"先审后写"：先把真实基线写进提案，再阻塞等用户决策
 * - 任何内部异常都返回 block（fail-safe），绝不静默放行
 */
import { isAbsolute, relative, resolve, sep } from "node:path";
import { t } from "../shared/i18n";
import { PROPOSAL_TITLE_PREFIX, type Locale } from "../shared/protocol";

export type EditApproval = "preview" | "auto" | "perTool";
export type BashApproval = "deny-dangerous" | "confirm" | "auto";

export interface GuardConfig {
  editApproval: EditApproval;
  bashApproval: BashApproval;
  allowUnsafe: boolean;
  protectedGlobs: string[];
  bashDenyPatterns: string[];
  /** proposal 落盘的根目录。 */
  spoolDir: string;
  /** 等用户决策的上限；超时按 block 处理。 */
  timeoutMs: number;
  /** 读取 before 内容的上限，超出则标记 truncated。 */
  maxBeforeBytes: number;
  /** 界面语言（拒因/拦截原因按它翻译）。 */
  locale: Locale;
}

/** pi 传给 tool_call 的最小结构；字段原样保留 pi 的命名。 */
export interface ToolCallEvent {
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
}

export interface ProposalStats {
  additions: number;
  deletions: number;
  approximate?: boolean;
}

export interface ProposalFile {
  path: string;
  existed: boolean;
  before: string | null;
  after: string | null;
  edits?: number;
  truncated?: boolean;
  stats?: ProposalStats;
}

export interface ProposalDoc {
  version: 1;
  toolCallId: string;
  toolName: string;
  cwd: string;
  createdAt: number;
  files: ProposalFile[];
  command: string | null;
}

/** 读文件的结果：缺失、可读、过大三种状态分开表达。 */
export interface ReadTextResult {
  existed: boolean;
  content: string | null;
  truncated: boolean;
}

/** guard 依赖的宿主能力（由 pi 的 ctx 与 node fs 适配）。 */
export interface GuardHost {
  cwd: string;
  sessionId: string;
  readTextFile(absPath: string): Promise<ReadTextResult>;
  writeProposal(relativePath: string, contents: string): Promise<void>;
  askSelect(title: string, options: readonly string[]): Promise<string | undefined>;
  now(): number;
}

export type GuardDecision = { block: true; reason: string } | undefined;

export { PROPOSAL_TITLE_PREFIX };
export const PROPOSAL_OPTIONS = ["Apply", "Reject", "Apply all"] as const;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_BEFORE_BYTES = 512 * 1024;

export const DEFAULT_PROTECTED_GLOBS = [
  ".git/**",
  "**/.git/**",
  "node_modules/**",
  "**/node_modules/**",
  ".env*",
  "**/.env*",
  "**/*.pem",
  "**/*.key",
  "**/.ssh/**",
];

/**
 * 无论 `bashApproval` 是哪一档都拦的命令（`allowUnsafe` 例外）。
 * 只针对根目录：`rm /`、`rm -rf /`、`rm -rvf /`、`rm -rf /*`。
 */
export const ALWAYS_DENY_PATTERNS = [
  "\\brm\\s+(?:-\\S+\\s+)*/+(?:\\./?)?(?:\\s|$|\\*)",
];

/**
 * `deny-dangerous` / `confirm` 下额外拦的命令。
 * rm 规则不依赖 flag 顺序/拼写（`-rf` / `-rvf` / `-fr` / `--recursive --force` 都命中），
 * 且覆盖所有绝对路径目标（含 /tmp）；相对路径（`rm -rf ./dist`）不误伤。
 */
export const DEFAULT_BASH_DENY_PATTERNS = [
  "\\brm\\s+(?:-\\S+\\s+)*/",
  "sudo\\s",
  "git reset --hard",
  "git clean -fdx",
  "curl[^|]*\\|\\s*sh",
  "chmod -R 777",
];

/**
 * 解析 `PI_BRIDGE_GUARD_CONFIG`；坏 JSON 或字段类型不对时回退默认值。
 * guard 不能因为配置写错就放行或全线阻断，所以这里是"宽容解析"。
 */
export function parseGuardConfig(raw: string | undefined): GuardConfig {
  const defaults: GuardConfig = {
    editApproval: "preview",
    bashApproval: "deny-dangerous",
    allowUnsafe: false,
    protectedGlobs: [...DEFAULT_PROTECTED_GLOBS],
    bashDenyPatterns: [...DEFAULT_BASH_DENY_PATTERNS],
    spoolDir: "",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxBeforeBytes: DEFAULT_MAX_BEFORE_BYTES,
    locale: "zh-CN",
  };
  if (!raw) return defaults;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (typeof parsed !== "object" || parsed === null) return defaults;
  const obj = parsed as Record<string, unknown>;

  const edit = obj.editApproval;
  const bash = obj.bashApproval;
  const globs = Array.isArray(obj.protectedGlobs)
    ? obj.protectedGlobs.filter((item): item is string => typeof item === "string")
    : defaults.protectedGlobs;
  const deny = Array.isArray(obj.bashDenyPatterns)
    ? obj.bashDenyPatterns.filter((item): item is string => typeof item === "string")
    : defaults.bashDenyPatterns;

  return {
    editApproval: edit === "auto" || edit === "perTool" ? edit : "preview",
    bashApproval: bash === "confirm" || bash === "auto" ? bash : "deny-dangerous",
    allowUnsafe: obj.allowUnsafe === true,
    protectedGlobs: globs,
    bashDenyPatterns: deny,
    spoolDir: typeof obj.spoolDir === "string" ? obj.spoolDir : "",
    timeoutMs:
      typeof obj.timeoutMs === "number" && Number.isFinite(obj.timeoutMs) && obj.timeoutMs >= 1000
        ? obj.timeoutMs
        : defaults.timeoutMs,
    maxBeforeBytes:
      typeof obj.maxBeforeBytes === "number" && obj.maxBeforeBytes > 0
        ? obj.maxBeforeBytes
        : defaults.maxBeforeBytes,
    locale: obj.locale === "en" ? "en" : "zh-CN",
  };
}

/** 把相对路径解析到 cwd 内；越界（`..` 或工作区外的绝对路径）返回 null。 */
export function resolveInsideCwd(cwd: string, target: string): { abs: string; rel: string } | null {
  if (!target) return null;
  const abs = isAbsolute(target) ? resolve(target) : resolve(cwd, target);
  const rel = relative(cwd, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
  return { abs, rel: rel.split(sep).join("/") };
}

/** 极简 glob：支持 `**`、`*`、`?`，路径分隔符统一成 `/`。 */
export function matchGlob(relativePath: string, glob: string): boolean {
  const path = relativePath.split(sep).join("/");
  let source = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i] ?? "";
    if (char === "*") {
      if (glob[i + 1] === "*") {
        // `**/` 可以匹配零个或多个目录层级
        if (glob[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  source += "$";
  try {
    return new RegExp(source).test(path);
  } catch {
    return false;
  }
}

/** 命中受保护路径时返回命中的 glob 名，否则 null。 */
export function matchProtected(relativePath: string, globs: readonly string[]): string | null {
  for (const glob of globs) {
    if (matchGlob(relativePath, glob)) return glob;
  }
  return null;
}

/** 命中危险命令时返回命中的规则，否则 null。非法正则按字面量包含处理。 */
export function matchDangerousCommand(command: string, patterns: readonly string[]): string | null {
  for (const pattern of patterns) {
    try {
      if (new RegExp(pattern).test(command)) return pattern;
    } catch {
      if (command.includes(pattern)) return pattern;
    }
  }
  return null;
}

/**
 * 行级 diff 统计（只算加/减行数，不生成完整 patch）。
 *
 * 超过 `maxLines` 时用"公共前缀 + 公共后缀"近似，标记 `approximate`，
 * 避免大文件在审批路径上做 O(n*m) 的 DP。
 */
export function diffStats(before: string, after: string, maxLines = 1000): ProposalStats {
  const a = before.length === 0 ? [] : before.split("\n");
  const b = after.length === 0 ? [] : after.split("\n");

  if (a.length > maxLines || b.length > maxLines) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    return {
      deletions: a.length - prefix - suffix,
      additions: b.length - prefix - suffix,
      approximate: true,
    };
  }

  // 两行滚动 DP，只保留 LCS 长度。
  let previous = new Uint32Array(b.length + 1);
  let current = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      current[j] =
        a[i - 1] === b[j - 1] ? (previous[j - 1] ?? 0) + 1 : Math.max(previous[j] ?? 0, current[j - 1] ?? 0);
    }
    const swap = previous;
    previous = current;
    current = swap;
    current.fill(0);
  }
  const lcs = previous[b.length] ?? 0;
  return { additions: b.length - lcs, deletions: a.length - lcs };
}

/** 从工具参数里取路径，兼容 pi 不同工具的字段名。 */
function pathOf(input: Record<string, unknown>): string {
  for (const key of ["path", "file_path", "file"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return "";
}

/** 内容字段，写工具用。 */
function contentOf(input: Record<string, unknown>): string {
  return typeof input.content === "string" ? input.content : "";
}

/**
 * 计算 edit 工具的预期结果：按 `edits`（或单组 oldText/newText）依次替换。
 *
 * 找不到 oldText 时抛错——宁可 fail-safe 阻断，也不展示错误的 diff。
 */
function applyEdits(before: string, input: Record<string, unknown>): { after: string; edits: number } {
  const rawEdits = Array.isArray(input.edits)
    ? input.edits
    : [{ oldText: input.oldText, newText: input.newText }];
  let text = before;
  let applied = 0;
  for (const raw of rawEdits) {
    if (typeof raw !== "object" || raw === null) continue;
    const edit = raw as Record<string, unknown>;
    const oldText = typeof edit.oldText === "string" ? edit.oldText : "";
    const newText = typeof edit.newText === "string" ? edit.newText : "";
    if (oldText.length === 0) continue;
    if (!text.includes(oldText)) throw new Error("oldText 不在文件当前内容中");
    // 用函数替换：String.replace 的字符串形式会展开 `$&` / `$1` / `$$`，
    // 导致提案 after 与真实写入不一致（审批链路失真）。语义保持"首个匹配替换"。
    text = text.replace(oldText, () => newText);
    applied += 1;
  }
  return { after: text, edits: applied };
}

/** 组装提案；读取/计算失败由调用方 fail-safe。 */
export async function buildProposal(
  event: ToolCallEvent,
  config: GuardConfig,
  host: GuardHost,
): Promise<ProposalDoc | null> {
  const base: ProposalDoc = {
    version: 1,
    toolCallId: event.toolCallId,
    toolName: event.toolName,
    cwd: host.cwd,
    createdAt: host.now(),
    files: [],
    command: null,
  };

  if (event.toolName === "bash") {
    const command = typeof event.input.command === "string" ? event.input.command : "";
    return { ...base, command };
  }

  if (event.toolName !== "edit" && event.toolName !== "write") return null;

  const inside = resolveInsideCwd(host.cwd, pathOf(event.input));
  if (!inside) throw new Error("目标路径不在工作区内");

  const read = await host.readTextFile(inside.abs);
  if (read.truncated) throw new Error("文件超过读取上限，无法计算真实 diff");

  const before = read.content ?? "";
  let after: string;
  let edits: number | undefined;
  if (event.toolName === "write") {
    after = contentOf(event.input);
  } else {
    const applied = applyEdits(before, event.input);
    after = applied.after;
    edits = applied.edits;
  }

  const file: ProposalFile = {
    path: inside.rel,
    existed: read.existed,
    before: read.existed ? before : null,
    after,
    stats: diffStats(before, after),
  };
  if (edits !== undefined) file.edits = edits;

  return { ...base, files: [file] };
}

/** shell 命令的策略结论：放行 / 硬拦 / 需要用户确认。 */
export type ShellDecision =
  | { kind: "allow" }
  | { kind: "block"; reason: string }
  | { kind: "confirm" };

/**
 * 统一的 shell 策略：guard（模型工具）与宿主（`!` 直通）共用同一套规则。
 *
 * 顺序：allowUnsafe → 无论策略都拦的根目录 rm → auto 全放行 →
 * 配置里的危险模式 → `deny-dangerous` 放行其余 → `confirm` 询问用户。
 */
export function decideShellCommand(
  command: string,
  config: Pick<GuardConfig, "bashApproval" | "bashDenyPatterns" | "allowUnsafe" | "locale">,
): ShellDecision {
  if (config.allowUnsafe) return { kind: "allow" };

  const always = matchDangerousCommand(command, ALWAYS_DENY_PATTERNS);
  if (always) {
    return { kind: "block", reason: t(config.locale, "guard.block.dangerous", { rule: always }) };
  }

  if (config.bashApproval === "auto") return { kind: "allow" };

  const hit = matchDangerousCommand(command, config.bashDenyPatterns);
  if (hit) return { kind: "block", reason: t(config.locale, "guard.block.dangerous", { rule: hit }) };

  if (config.bashApproval === "confirm") return { kind: "confirm" };
  return { kind: "allow" };
}

/** 把用户回答映射成决策；非 Apply 一律阻断并带上理由。 */
function decisionFromAnswer(answer: string | undefined, target: string, locale: Locale): GuardDecision {
  if (answer === "Apply" || answer === "Apply all") return undefined;
  if (typeof answer === "string" && answer.startsWith("Reject")) {
    // 审批面板可以把行内评论放进回包："Reject: <comment>"。
    const comment = answer.slice("Reject".length).replace(/^:\s*/, "").trim();
    return {
      block: true,
      reason: comment
        ? t(locale, "guard.reject.writeComment", { target, comment })
        : t(locale, "guard.reject.write", { target }),
    };
  }
  return { block: true, reason: t(locale, "guard.cancel.write") };
}

const TIMEOUT = Symbol("timeout");

/** 等用户回答，超时返回 TIMEOUT（而不是无限挂起）。 */
async function askWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMEOUT>((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout(TIMEOUT), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * tool_call 的总入口：返回 `{block:true}` 拦截，`undefined` 放行。
 *
 * 所有异常都转成 block（fail-safe），绝不让 guard 的错误变成"静默放行"。
 *
 * @param allowlist 会话级"Apply all"集合（按 toolName）
 */
export async function handleToolCall(
  event: ToolCallEvent,
  config: GuardConfig,
  host: GuardHost,
  allowlist: Set<string>,
): Promise<GuardDecision> {
  try {
    return await decide(event, config, host, allowlist);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { block: true, reason: t(config.locale, "guard.error", { error: message }) };
  }
}

/** 实际决策流程；异常由 handleToolCall 兜底。 */
async function decide(
  event: ToolCallEvent,
  config: GuardConfig,
  host: GuardHost,
  allowlist: Set<string>,
): Promise<GuardDecision> {
  // allowUnsafe 是唯一的"全关"开关（UI 必须常驻红条，见 settings-mapping.md）。
  if (config.allowUnsafe) return undefined;

  if (event.toolName === "bash") {
    const command = typeof event.input.command === "string" ? event.input.command : "";
    const shell = decideShellCommand(command, config);
    if (shell.kind === "block") return { block: true, reason: shell.reason };
    if (shell.kind === "allow") return undefined;
    if (allowlist.has("bash")) return undefined;

    const proposal = await buildProposal(event, config, host);
    if (!proposal) return { block: true, reason: t(config.locale, "guard.block.noShellProposal") };
    await writeProposal(proposal, host);

    const answer = await askWithTimeout(
      host.askSelect(`${PROPOSAL_TITLE_PREFIX}${event.toolCallId}`, ["Apply", "Reject"]),
      config.timeoutMs,
    );
    if (answer === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };
    if (answer === "Apply") return undefined;
    if (typeof answer === "string" && answer.startsWith("Reject")) {
      const comment = answer.slice("Reject".length).replace(/^:\s*/, "").trim();
      return {
        block: true,
        reason: comment
          ? t(config.locale, "guard.reject.shellComment", { comment })
          : t(config.locale, "guard.reject.shell"),
      };
    }
    return { block: true, reason: t(config.locale, "guard.cancel.shell") };
  }

  if (event.toolName !== "edit" && event.toolName !== "write") return undefined;

  // 硬拦截：路径越界与受保护 glob
  const inside = resolveInsideCwd(host.cwd, pathOf(event.input));
  if (!inside) return { block: true, reason: t(config.locale, "guard.block.outside") };
  const protectedGlob = matchProtected(inside.rel, config.protectedGlobs);
  if (protectedGlob) {
    return { block: true, reason: t(config.locale, "guard.block.protected", { rule: protectedGlob }) };
  }

  if (config.editApproval === "auto") return undefined;
  if (allowlist.has(event.toolName)) return undefined;

  const proposal = await buildProposal(event, config, host);
  if (!proposal) return { block: true, reason: t(config.locale, "guard.block.noProposal") };
  await writeProposal(proposal, host);

  if (config.editApproval === "perTool") {
    const answer = await askWithTimeout(
      host.askSelect(`${PROPOSAL_TITLE_PREFIX}${event.toolCallId}`, ["Apply", "Reject"]),
      config.timeoutMs,
    );
    if (answer === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };
    return decisionFromAnswer(answer, inside.rel, config.locale);
  }

  const answer = await askWithTimeout(
    host.askSelect(`${PROPOSAL_TITLE_PREFIX}${event.toolCallId}`, [...PROPOSAL_OPTIONS]),
    config.timeoutMs,
  );
  if (answer === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };
  if (answer === "Apply all") allowlist.add(event.toolName);
  return decisionFromAnswer(answer, inside.rel, config.locale);
}

/** 提案落盘路径：`<sessionId>/<toolCallId>.json`。 */
async function writeProposal(proposal: ProposalDoc, host: GuardHost): Promise<void> {
  const json = `${JSON.stringify(proposal, null, 2)}\n`;
  await host.writeProposal(`${host.sessionId}/${proposal.toolCallId}.json`, json);
}
