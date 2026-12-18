/**
 * guard 的决策核心：纯逻辑 + 端口注入，便于直接单测（不依赖 pi 运行时）。
 *
 * 行为契约见 docs/rpc-adapter.md §4：
 * - 硬拦截（路径越界、受保护 glob、危险 shell）优先于一切审批模式
 * - 写入默认"先审后写"：先把真实基线写进提案，再阻塞等用户决策
 * - 任何内部异常都返回 block（fail-safe），绝不静默放行
 */
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { t } from "../shared/i18n";
import { PROPOSAL_TITLE_PREFIX, type Locale } from "../shared/protocol";

export type EditApproval = "preview" | "auto" | "perTool" | "autoApprove";
export type BashApproval = "deny-dangerous" | "confirm" | "auto" | "autoApprove";
/** MCP / 未知工具是否进审批链（默认 off = 保持直接放行，F03）。 */
export type OtherApproval = "off" | "confirm" | "autoApprove";

/** 只读/交互类工具：即使 otherApproval=confirm 也不该进审批链。 */
const NON_APPROVAL_TOOLS = new Set([
  "read",
  "grep",
  "find",
  "ls",
  "web_search",
  "web_fetch",
  "ask_questions",
  "ask_user_question",
  "pi_subagent",
]);

/**
 * 这个工具名是否“只读/交互类”：静态白名单，或宿主下发的只读工具（当前是 `vscode_*` 里的两个读工具）。
 *
 * 不用“`vscode_` 前缀全放行”：`vscode_terminal`（执行）与 `vscode_lsp` 的 rename/format（写）
 * 必须留在审批/硬拒绝路径上（D30）。
 */
function isNonApprovalTool(toolName: string, config: GuardConfig): boolean {
  return NON_APPROVAL_TOOLS.has(toolName) || (config.readOnlyTools?.includes(toolName) ?? false);
}

export interface GuardConfig {
  editApproval: EditApproval;
  bashApproval: BashApproval;
  otherApproval: OtherApproval;
  allowUnsafe: boolean;
  protectedGlobs: string[];
  bashDenyPatterns: string[];
  /**
   * 宿主桥下发的**只读**工具名（D30）：它们在 `otherApproval=confirm` 下也不进审批链。
   * 由宿主按当前能力表派生，不读用户配置；缺省为空（只有静态白名单生效）。
   */
  readOnlyTools?: string[];
  /** 编辑器里有未保存修改的文件（相对路径，T186）：命中的写盘提案弹审批卡并说明。 */
  dirtyPaths?: string[];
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
  /** 危险命令的命中规则（卡片上展示，T25）。 */
  reason?: string;
  /** 非文件/非 shell 工具（MCP 等）的参数摘要，审批卡上展示（F03）。 */
  argsPreview?: string;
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
  /** 解析符号链接后的真实路径；文件不存在返回 null（T163：防工作区内软链写到 cwd 外）。 */
  realpath?(absPath: string): Promise<string | null>;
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
 * 无论 `bashApproval` 是哪一档都拦的正则规则（`allowUnsafe` 例外）。
 *
 * 正则只覆盖根目录字面量（`rm /` / `rm -rf /` / `rm -rf /*`）；
 * `~`、`$HOME`、`..`、`cd / && rm -rf *` 等语义化判定见 `matchDangerousRm`。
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
    otherApproval: "off",
    allowUnsafe: false,
    protectedGlobs: [...DEFAULT_PROTECTED_GLOBS],
    bashDenyPatterns: [...DEFAULT_BASH_DENY_PATTERNS],
    readOnlyTools: [],
    dirtyPaths: [],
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
  // 空数组回退默认：这两项只能放宽，不能静默关掉（宿主侧同样处理，双保险）。
  const globs = nonEmptyStrings(obj.protectedGlobs) ?? defaults.protectedGlobs;
  const deny = nonEmptyStrings(obj.bashDenyPatterns) ?? defaults.bashDenyPatterns;

  return {
    editApproval: edit === "auto" || edit === "perTool" || edit === "autoApprove" ? edit : "preview",
    bashApproval:
      bash === "confirm" || bash === "auto" || bash === "autoApprove" ? bash : "deny-dangerous",
    otherApproval:
      obj.otherApproval === "confirm" || obj.otherApproval === "autoApprove"
        ? obj.otherApproval
        : "off",
    allowUnsafe: obj.allowUnsafe === true,
    protectedGlobs: globs,
    bashDenyPatterns: deny,
    readOnlyTools: nonEmptyStrings(obj.readOnlyTools) ?? [],
    dirtyPaths: nonEmptyStrings(obj.dirtyPaths) ?? [],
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

/** 非空字符串数组；空数组/全空白视为"没有配置"，返回 null 让调用方回退默认。 */
function nonEmptyStrings(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const kept = value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
  return kept.length > 0 ? kept : null;
}

/** 把相对路径解析到 cwd 内；越界（`..` 或工作区外的绝对路径）返回 null。 */
export function resolveInsideCwd(cwd: string, target: string): { abs: string; rel: string } | null {
  if (!target) return null;
  const abs = isAbsolute(target) ? resolve(target) : resolve(cwd, target);
  const rel = relative(cwd, abs);
  // `..foo` 是合法文件名；只有 `..` 本身或以 `../`（Windows `..\\`）开头才是越界。
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return { abs, rel: rel.split(sep).join("/") };
}

/**
 * 符号链接下的真实路径是否仍在 cwd 内（T163）。
 *
 * 目标不存在（新建文件）时向上找最深的已存在祖先做 realpath（软链目录下新建也拦）。
 * 未注入 `realpath` 端口时保持旧行为（返回 true）；无法解析时 fail-safe 拒绝。
 */
async function realPathInsideCwd(host: GuardHost, absTarget: string): Promise<boolean> {
  const realpath = host.realpath;
  if (!realpath) return true;
  const realCwd = (await realpath(host.cwd)) ?? resolve(host.cwd);
  let probe = absTarget;
  for (let depth = 0; depth < 32; depth += 1) {
    const real = await realpath(probe);
    if (real) {
      const rel = relative(realCwd, real);
      return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
    }
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  return false;
}

/**
 * 解析目标路径的真实路径：目标尚不存在时向上找最深已存在祖先做 realpath，再拼回后缀（T229）。
 */
async function realPathWithSuffix(host: GuardHost, absTarget: string): Promise<string | null> {
  if (!host.realpath) return null;
  let probe = absTarget;
  const suffix: string[] = [];
  for (let depth = 0; depth < 32; depth += 1) {
    const real = await host.realpath(probe);
    if (real) return suffix.length > 0 ? join(real, ...suffix.reverse()) : real;
    const parent = dirname(probe);
    if (parent === probe) break;
    suffix.push(basename(probe));
    probe = parent;
  }
  return null;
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

  // MCP / 未知工具：没有文件 diff，只带参数摘要供审批卡展示（F03）。
  if (event.toolName !== "edit" && event.toolName !== "write") {
    return { ...base, argsPreview: argsPreview(event.input) };
  }

  const inside = resolveInsideCwd(host.cwd, pathOf(event.input));
  if (!inside) throw new Error("目标路径不在工作区内");

  const read = await host.readTextFile(inside.abs);
  if (read.truncated) {
    // 超过读取上限（T139）：write 仍能给出完整的 after，降级为 truncated 提案；
    // edit 无法计算 after、也无法校验 oldText 是否命中，盲批会放行未知改动，保留 fail-safe block。
    if (event.toolName !== "write") throw new Error("文件超过读取上限，无法计算真实 diff");
    const file: ProposalFile = {
      path: inside.rel,
      existed: read.existed,
      before: null,
      after: contentOf(event.input),
      truncated: true,
    };
    return { ...base, files: [file] };
  }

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
  | { kind: "confirm" }
  /**
   * 危险命令：不再直接拒绝，交给用户决定（T25）。
   *
   * `level` 决定确认强度：`always`（根目录 rm 等不可逆）需要二次确认；
   * `pattern`（配置里的危险模式）与 `protected`（写入受保护路径）一次确认即可。
   */
  | { kind: "dangerous"; level: "always" | "pattern" | "protected"; rule: string };

/**
 * 统一的 shell 策略：guard（模型工具）与宿主（`!` 直通）共用同一套规则。
 *
 * 顺序：allowUnsafe → 无论策略都拦的根目录 rm → 受保护路径写入 → auto 放行普通命令 →
 * 配置里的危险模式 → `deny-dangerous` 放行其余 → `confirm` 询问用户。
 */
export function decideShellCommand(
  command: string,
  config: Pick<GuardConfig, "bashApproval" | "bashDenyPatterns" | "allowUnsafe" | "locale"> &
    Partial<Pick<GuardConfig, "protectedGlobs">> & { cwd?: string; homeDir?: string },
): ShellDecision {
  if (config.allowUnsafe) return { kind: "allow" };

  // 不可逆：任何档位都要问，且问两次（T25）。
  const always = matchDangerousCommand(command, ALWAYS_DENY_PATTERNS) ?? matchDangerousRm(command, config.cwd, config.homeDir);
  if (always) return { kind: "dangerous", level: "always", rule: always };

  // 受保护路径写入在任何档位都要问（与 edit/write 的硬拦截对齐）。
  const protectedRule = matchProtectedShellTarget(command, config.cwd, config.protectedGlobs);
  if (protectedRule) return { kind: "dangerous", level: "protected", rule: protectedRule };

  if (config.bashApproval === "auto") return { kind: "allow" };

  const hit = matchDangerousCommand(command, config.bashDenyPatterns);
  if (hit) return { kind: "dangerous", level: "pattern", rule: hit };

  if (config.bashApproval === "confirm" || config.bashApproval === "autoApprove") {
    return { kind: "confirm" };
  }
  return { kind: "allow" };
}

/** 展开 `~` 与 `$HOME`/`${HOME}`（shell 引号内的变量也会展开，这里一律展开，误报侧安全）。 */
function expandHomeTarget(raw: string, home: string): string {
  if (raw === "~") return home;
  if (raw.startsWith("~/")) return `${home}${raw.slice(1)}`;
  if (raw === "$HOME" || raw === "${HOME}") return home;
  if (raw.startsWith("$HOME/")) return `${home}${raw.slice(5)}`;
  if (raw.startsWith("${HOME}/")) return `${home}${raw.slice(7)}`;
  return raw;
}

/** `parent` 是否是 `child` 的真祖先（两者都需是已规范化的绝对路径）。 */
function isAncestorPath(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !escapesUp(rel) && !isAbsolute(rel);
}

/** 相对路径是否向上越出（只认 `..` 与 `../…`，避免把 `..cache` 当越界）。 */
function escapesUp(rel: string): boolean {
  return rel === ".." || rel.startsWith(`..${sep}`);
}

/** 拆分一个 shell 段为 token（引号内内容与相邻片段拼接，过滤空串）。 */
function tokenizeShellSegment(segment: string): string[] {
  const cleaned = segment.replace(
    /^\s*(?:[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=(?:"[^"]*"|'[^']*'|[^\s"']+)+\s*)+/,
    "",
  );
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (const char of cleaned) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) tokens.push(current);
      current = "";
      started = false;
      continue;
    }
    current += char;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}

/**
 * 语义化识别危险的 `rm`（T134）：目标是根目录、家目录（含父级），或相对路径越出当前工作区。
 *
 * 正则只能匹配 `/` 开头的字面量，`rm -rf ~` / `"$HOME"` / `..` / `cd / && rm -rf *` 都会漏。
 * 这里剥离引号、展开 `~` 与 `$HOME`、跟踪段内 `cd` 改变后的 cwd，再做包含性判断。
 * 命中返回规则名（`rm root` / `rm home` / `rm cwd` / `rm outside cwd`），否则 null。
 *
 * `cwd` 缺省时不回退到扩展宿主自己的 cwd：只做 root/home 判定，跳过 cwd 相关判定；
 * `homeDir` 缺省时回退到 `os.homedir()`（宿主没显式传时仍能堵住 `rm -rf ~`）。
 * 已知漏网：命令替换（`$(echo ~)`）与词内转义命令名（`r\m`）；前导 `\rm` 可识别。
 * 已登记在 `docs/rpc-adapter.md §4.4`。
 */
export function matchDangerousRm(
  command: string,
  cwd: string | undefined,
  homeDir: string | undefined,
): string | null {
  const home = resolve(homeDir ?? homedir());
  const root = resolve("/");
  let effectiveCwd: string | undefined = cwd === undefined ? undefined : resolve(cwd);

  for (const segment of splitShellSegments(command)) {
    const tokens = tokenizeShellSegment(segment);
    if (tokens.length === 0) continue;
    // 跳过 sudo/env/timeout 包装（含其取值参数）与前置赋值，定位真正的命令名。
    let index = 0;
    let wrapper = "";
    while (index < tokens.length) {
      const token = tokens[index] ?? "";
      const name = token.replace(/^.*\//, "").replace(/^\\/, "");
      if (/^(?:sudo|env|command|exec|nohup|time|timeout|nice|stdbuf|if|then|elif|else|fi|for|while|until|do|done|case|esac|!|\{|\})$/.test(name)) {
        wrapper = name;
        index += 1;
        continue;
      }
      if (token.startsWith("-")) {
        index += 1;
        const takesValue =
          (wrapper === "sudo" && /^-[A-Za-z]*[ugpCDRTUcharta]$/.test(token)) ||
          (wrapper === "env" && ["-u", "-C", "-a", "--unset", "--chdir", "--argv0"].includes(token)) ||
          (wrapper === "nice" && token === "-n") ||
          (wrapper === "timeout" && ["-s", "-k", "--signal", "--kill-after"].includes(token)) ||
          (wrapper === "stdbuf" && ["-i", "-o", "-e", "--input", "--output", "--error"].includes(token));
        if (takesValue && index < tokens.length) index += 1;
        continue;
      }
      if (/^(?:[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=|\d+)/.test(token)) {
        index += 1;
        continue;
      }
      break;
    }
    const name = (tokens[index] ?? "").replace(/^.*\//, "").replace(/^\\/, "");
    const args = tokens.slice(index + 1);
    if (name === "cd") {
      const target = args.find((value) => value && !value.startsWith("-"));
      if (target) {
        const expanded = expandHomeTarget(target, home);
        if (isAbsolute(expanded)) effectiveCwd = resolve(expanded);
        else if (effectiveCwd) effectiveCwd = resolve(effectiveCwd, expanded);
      }
      continue;
    }
    if (name !== "rm") continue;
    for (const rawArg of args) {
      if (!rawArg || rawArg.startsWith("-")) continue;
      // `~` / `$HOME` 展开后是绝对路径，不依赖 cwd；未知 cwd 时相对路径无法判定，直接跳过。
      const expandedTarget = expandHomeTarget(rawArg, home);
      if (!isAbsolute(expandedTarget) && !effectiveCwd) continue;
      let rawTarget = expandedTarget.replace(/\*+$/, "");
      if (rawTarget === "") rawTarget = ".";
      if (rawTarget.length > 1) rawTarget = rawTarget.replace(/\/+$/, "") || "/";
      const abs = rawTarget === "/" ? root : resolve(effectiveCwd ?? root, rawTarget);
      if (abs === root) return "rm root";
      if (abs === home || isAncestorPath(abs, home)) return "rm home";
      if (!effectiveCwd) continue;
      if (abs === effectiveCwd || isAncestorPath(abs, effectiveCwd)) return "rm cwd";
      const rel = relative(effectiveCwd, abs);
      if ((escapesUp(rel) || isAbsolute(rel)) && !isAbsolute(expandedTarget)) {
        // 相对路径越出 cwd（`..` / `../..`）；绝对路径仍归 deny 模式（/tmp 等不在此升级）。
        return "rm outside cwd";
      }
    }
  }
  return null;
}

/** 按 `;`/`|`/`&`/换行切 shell 段，但忽略引号内的分隔符（sed 的 `s|a|b|` 很常见）。 */
function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (const char of command) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === ";" || char === "|" || char === "&" || char === "\n") {
      if (current.trim()) segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) segments.push(current);
  return segments;
}


/** 提取重定向目标：只认引号外的 `>`/`>>`/`>|`，目标本身允许带引号。 */
function shellRedirectTargets(command: string): string[] {
  const targets: string[] = [];
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char !== ">") continue;
    let cursor = index + 1;
    if (command[cursor] === ">" || command[cursor] === "|") cursor += 1;
    while (command[cursor] === " " || command[cursor] === "\t") cursor += 1;
    let target = "";
    let targetQuote: "'" | '"' | null = null;
    for (; cursor < command.length; cursor += 1) {
      const next = command[cursor] ?? "";
      if (targetQuote) {
        if (next === targetQuote) targetQuote = null;
        else target += next;
        continue;
      }
      if (next === "'" || next === '"') {
        targetQuote = next;
        continue;
      }
      if (/\s|[|;&<>]/.test(next)) break;
      target += next;
    }
    if (target) targets.push(target);
    index = cursor;
  }
  return targets;
}

/**
 * shell 里“写文件”的目标是否落在受保护路径上（重定向/tee/sed -i/cp/mv/install/perl -pi/dd/truncate/rm/rmdir/unlink/shred）。
 *
 * 只识别写命令的路径样 token；`cat .env`、`sed -n` 这类读取不拦。
 * 真正危险的是把内容写进 `.ssh/`、`.env`、`.git/` 这些位置。
 */
export function matchProtectedShellTarget(
  command: string,
  cwd: string | undefined,
  globs: readonly string[] | undefined,
): string | null {
  if (!globs || globs.length === 0) return null;
  const targets = new Set<string>();

  // 只认引号外的重定向；目标本身允许 `> ".env"`。
  for (const target of shellRedirectTargets(command)) targets.add(target);

  // 按命令分隔符分段，只看每段真正的命令名；避免 grep/sed 的“脚本文本里出现 cp”误判。
  for (const segment of splitShellSegments(command)) {
    // 先移除 VAR="a b" 这类带空格的赋值，避免引号把它拆成两个 token。
    const cleaned = segment.replace(
      /^\s*(?:[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=(?:"[^"]*"|'[^']*'|[^\s"']+)+\s*)+/,
      "",
    );
    const tokens = [
      ...cleaned.matchAll(
        /'[^']*'|"[^"]*"|[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=(?:"[^"]*"|'[^']*'|[^\s"']+)+|[^\s|;&<>]+/g,
      ),
    ].map((match) =>
      (match[0] ?? "").replace(/^["']|["']$/g, ""),
    );
    let index = 0;
    let wrapper = "";
    while (index < tokens.length) {
      const token = tokens[index] ?? "";
      const normalized = token.replace(/^.*\//, "");
      if (/^(?:sudo|env|command|nohup|time|timeout|nice|stdbuf)$/.test(normalized)) {
        wrapper = normalized;
        index += 1;
        continue;
      }
      if (token.startsWith("-")) {
        index += 1;
        const takesValue =
          (wrapper === "sudo" && /^-[A-Za-z]*[ugpCDRTUcharta]$/.test(token)) ||
          (wrapper === "nice" && token === "-n") ||
          (wrapper === "timeout" && ["-s", "-k", "--signal", "--kill-after"].includes(token)) ||
          (wrapper === "sudo" && [
            "-u", "-g", "-p", "-C", "-D", "-R", "-T", "-U", "-r",
            "-h", "-t", "-c",
            "--user", "--group", "--prompt", "--close-from", "--chdir", "--chroot",
            "--command-timeout", "--other-user", "--role", "--host", "--type", "--login-class",
          ].includes(token)) ||
          (wrapper === "env" && [
            "-u", "-C", "-a", "--unset", "--chdir", "--argv0",
          ].includes(token)) ||
          (wrapper === "stdbuf" && ["-i", "-o", "-e", "--input", "--output", "--error"].includes(token));
        if (takesValue && index < tokens.length) index += 1;
        continue;
      }
      // 跳过 `env FOO=1` / `timeout 5` 这类包装参数。
      if (/^(?:[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=|\d+)/.test(token)) {
        index += 1;
        continue;
      }
      break;
    }
    const commandToken = (tokens[index] ?? "").replace(/^.*\//, "");
    const flags = tokens
      .slice(index + 1)
      .filter((token) => token.startsWith("-"))
      .join(" ");
    const writeCommand =
      /^(?:cp|mv|install|truncate|tee|dd|rm|rmdir|unlink|shred)$/.test(commandToken) ||
      (commandToken === "sed" && /(?:^|\s)(?:-[A-Za-z]*i|--in-place)/.test(flags)) ||
      (commandToken === "perl" && /(?:^|\s)-[A-Za-z]*i/.test(flags));
    if (!writeCommand) continue;
    const attached: string[] = [];
    for (const token of tokens.slice(index + 1)) {
      const match = /^(?:--target-directory=|-t)(.+)$/.exec(token);
      if (match?.[1]) attached.push(match[1]);
    }
    const args = tokens.slice(index + 1).filter((value) => value && !value.startsWith("-"));
    args.push(...attached);
    // 所有非 flag 参数都当候选（宁多问不可漏）：cp -t、sed 多文件、redirect 后缀都能覆盖。
    for (const value of args) {
      const target = value.startsWith("of=") ? value.slice(3) : value;
      targets.add(target.replace(/^["']|["']$/g, ""));
    }
    // dd 的目标在 `of=` 参数里，可能在 flags 位置。
    if (commandToken === "dd") {
      for (const value of tokens) {
        if (value.startsWith("of=")) targets.add(value.slice(3).replace(/^["']|["']$/g, ""));
      }
    }
  }

  for (const target of targets) {
    // 绝对路径：换算成相对 cwd 的路径再匹配，命中 glob 才算。
    const rel = cwd && isAbsolute(target) ? relative(cwd, target).split(sep).join("/") : target.replace(/^\.\//, "");
    // 绝对路径在工作区外时 rel 会变成 ../../...；去掉前导斜杠后仍用完整路径匹配
    // `**/.ssh/**`、`**/*.pem` 这类 glob，否则越界目标会被静默放过。
    const relPath = rel.startsWith("../") ? target.replace(/^\/+/, "") : rel;
    const rule = matchProtected(relPath, globs) ?? matchProtected(`${relPath.replace(/\/+$/, "")}/`, globs);
    if (rule) return rule;
  }
  return null;
}


/** 危险命令的审批选项（线上值，UI 负责本地化，§4.4）。 */
export const DANGER_OPTIONS = ["Run", "Edit & run", "Reject"] as const;
/** 不可逆命令的第一次选项：措辞更重，且必须再过一次确认。 */
export const DANGER_ALWAYS_OPTIONS = ["Run anyway", "Edit & run", "Reject"] as const;

/**
 * 危险 shell 的完整审批流程（T25）。
 *
 * - `always`（根目录 rm 等不可逆）：先问“是否仍要运行”，选 `Run anyway` 后再确认一次
 * - `Edit & run`：原调用 block，宿主随后用修改后的命令走 `bash` RPC 执行
 * - 其余（含带评论的 Reject）按拒绝处理
 */
async function decideDangerousShell(
  shell: Extract<ShellDecision, { kind: "dangerous" }>,
  event: ToolCallEvent,
  config: GuardConfig,
  host: GuardHost,
): Promise<GuardDecision> {
  const title = `${PROPOSAL_TITLE_PREFIX}${event.toolCallId}`;
  const options = shell.level === "always" ? DANGER_ALWAYS_OPTIONS : DANGER_OPTIONS;

  const answer = await askWithTimeout(host.askSelect(title, [...options]), config.timeoutMs);
  if (answer === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };

  if (answer === "Edit & run") return { block: true, reason: t(config.locale, "guard.dangerous.edit") };

  const runnable = answer === "Run" || answer === "Run anyway";
  if (!runnable) return rejectionFromAnswer(answer, config.locale);

  if (shell.level === "always") {
    // 不可逆：第二次确认，默认不执行。
    const confirm = await askWithTimeout(
      host.askSelect(title, [t(config.locale, "guard.dangerous.confirmRun"), t(config.locale, "guard.dangerous.cancel")]),
      config.timeoutMs,
    );
    if (confirm === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };
    if (confirm !== t(config.locale, "guard.dangerous.confirmRun")) {
      return { block: true, reason: t(config.locale, "guard.cancel.shell") };
    }
  }
  return undefined;
}

/** 把 shell 的拒绝回答（可带 `Reject: <comment>`）映射成 block。 */
function rejectionFromAnswer(answer: string | undefined, locale: Locale): GuardDecision {
  if (typeof answer === "string" && answer.startsWith("Reject")) {
    const comment = answer.slice("Reject".length).replace(/^:\s*/, "").trim();
    return {
      block: true,
      reason: comment
        ? t(locale, "guard.reject.shellComment", { comment })
        : t(locale, "guard.reject.shell"),
    };
  }
  return { block: true, reason: t(locale, "guard.cancel.shell") };
}

/** 参数摘要上限：审批卡只用来判断"它要干什么"，不需要全文。 */
const MAX_ARGS_PREVIEW = 400;

/** 把工具参数压成一行摘要（截断到上限）。 */
export function argsPreview(input: Record<string, unknown>): string {
  let json: string;
  try {
    json = JSON.stringify(input) ?? "{}";
  } catch {
    json = "{}";
  }
  return json.length > MAX_ARGS_PREVIEW ? `${json.slice(0, MAX_ARGS_PREVIEW)}…` : json;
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
    const shell = decideShellCommand(command, { ...config, cwd: host.cwd });
    if (shell.kind === "allow") return undefined;

    // 危险命令永远走审批：allowlist 必须在它之后判断，否则将来给 shell 加
    // "Apply all" 就会绕过 `level: "always"` 的二次确认。
    if (shell.kind === "dangerous") {
      const proposal = await buildProposal(event, config, host);
      if (!proposal) return { block: true, reason: t(config.locale, "guard.block.noShellProposal") };
      proposal.reason = t(config.locale, "guard.dangerous.reason", { rule: shell.rule });
      await writeProposal(proposal, host);
      return decideDangerousShell(shell, event, config, host);
    }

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
    return rejectionFromAnswer(answer, config.locale);
  }

  // MCP / 未知工具（F03）：默认不拦；`otherApproval=confirm` 时进审批链，但没有文件 diff。
  if (event.toolName !== "edit" && event.toolName !== "write") {
    if (config.otherApproval === "off" || isNonApprovalTool(event.toolName, config)) return undefined;
    if (allowlist.has(event.toolName)) return undefined;

    const proposal = await buildProposal(event, config, host);
    if (!proposal) return { block: true, reason: t(config.locale, "guard.block.noProposal") };
    await writeProposal(proposal, host);

    const answer = await askWithTimeout(
      host.askSelect(`${PROPOSAL_TITLE_PREFIX}${event.toolCallId}`, ["Apply", "Reject"]),
      config.timeoutMs,
    );
    if (answer === TIMEOUT) return { block: true, reason: t(config.locale, "guard.timeout") };
    if (answer === "Apply") return undefined;
    return {
      block: true,
      reason:
        typeof answer === "string" && answer.startsWith("Reject")
          ? t(config.locale, "guard.reject.other", { tool: event.toolName })
          : t(config.locale, "guard.cancel.other", { tool: event.toolName }),
    };
  }

  // 硬拦截：路径越界（含符号链接真实路径，T163）与受保护 glob
  const inside = resolveInsideCwd(host.cwd, pathOf(event.input));
  if (!inside) return { block: true, reason: t(config.locale, "guard.block.outside") };
  if (!(await realPathInsideCwd(host, inside.abs))) {
    return { block: true, reason: t(config.locale, "guard.block.outside") };
  }
  const protectedGlob = matchProtected(inside.rel, config.protectedGlobs);
  if (protectedGlob) {
    return { block: true, reason: t(config.locale, "guard.block.protected", { rule: protectedGlob }) };
  }
  // 工作区内软链指向受保护文件/目录：按真实路径（目标不存在时拼回后缀）再匹配一次（T229）。
  if (host.realpath) {
    const realTarget = await realPathWithSuffix(host, inside.abs);
    if (realTarget) {
      const realCwd = (await host.realpath(host.cwd)) ?? resolve(host.cwd);
      const realRel = relative(realCwd, realTarget);
      if (realRel && realRel !== ".." && !realRel.startsWith(`..${sep}`) && !isAbsolute(realRel)) {
        const realProtected = matchProtected(realRel.split(sep).join("/"), config.protectedGlobs);
        if (realProtected) {
          return { block: true, reason: t(config.locale, "guard.block.protected", { rule: realProtected }) };
        }
      }
    }
  }

  // 脏缓冲区保护（T186）：命中未保存文件时不走 allowlist/auto 静默写入，必须弹审批卡并说明。
  const isDirty = (config.dirtyPaths ?? []).some((dirty) => dirty.replace(/^\.\//, "") === inside.rel);
  if (!isDirty && allowlist.has(event.toolName)) return undefined;

  const proposal = await buildProposal(event, config, host);
  if (!proposal) return { block: true, reason: t(config.locale, "guard.block.noProposal") };
  if (isDirty) proposal.reason = t(config.locale, "guard.dirty.reason", { path: inside.rel });
  await writeProposal(proposal, host);

  // auto：直接放行，但仍写只读提案（diff 回看 + auto 撤销需要 existed 判断）；脏文件例外。
  if (config.editApproval === "auto" && !isDirty) return undefined;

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
