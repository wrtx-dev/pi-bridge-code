/**
 * C/L2 设置的读取与归一化（从 host.ts 拆出）。
 *
 * 只依赖注入的配置读取端口，不碰 vscode；所有宽松输入都收敛成协议里的枚举，
 * 避免界面拿到配置里的任意字符串。
 */
import type { ApprovalModes, ChatState, Locale } from "../../shared/protocol";
import type { LaunchConfig } from "./launch-args";
import type { PromptLimits } from "./prompt-builder";
import {
  DEFAULT_BASH_DENY_PATTERNS,
  DEFAULT_MAX_BEFORE_BYTES,
  DEFAULT_PROTECTED_GLOBS,
  DEFAULT_TIMEOUT_MS,
} from "../../pi-guard/guard-core";

export interface ConfigReader {
  get<T>(key: string, fallback: T): T;
  /** VS Code `WorkspaceConfiguration.inspect`；用来识别并忽略 workspace 级覆盖（T135）。 */
  inspect?<T>(key: string): ConfigInspectResult<T> | undefined;
}

/** 只声明用到的字段；其余字段（语言级值）不参与判定。 */
export interface ConfigInspectResult<T> {
  defaultValue?: T;
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
}

/**
 * 只读用户/应用级值（T135）：忽略 workspace / workspaceFolder 覆盖。
 *
 * 安全与启动设置（审批档、allowUnsafe、保护规则、可执行文件、extraArgs 等）不允许被仓库里的
 * `.vscode/settings.json` 改写；没有 `inspect` 端口时回退到 `get`（兼容旧测试与旧 VS Code）。
 * 只要存在 workspace/folder 值，就以 global 值（或默认值）为准，不使用 effective 值。
 */
function appScopedGet<T>(config: ConfigReader, key: string, fallback: T): T {
  const inspected = config.inspect?.<T>(key);
  if (!inspected) return config.get<T>(key, fallback);
  const overridden =
    inspected.workspaceValue !== undefined || inspected.workspaceFolderValue !== undefined;
  if (!overridden) return config.get<T>(key, fallback);
  if (inspected.globalValue !== undefined) return inspected.globalValue;
  if (inspected.defaultValue !== undefined) return inspected.defaultValue;
  return fallback;
}

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevelValue = (typeof THINKING_LEVELS)[number];

/** guard 配置快照（C 层）；locale 用于 guard 内部的拒因文案。 */
export interface GuardSettings {
  editApproval: "preview" | "auto" | "perTool" | "autoApprove";
  bashApproval: "deny-dangerous" | "confirm" | "auto" | "autoApprove";
  /** MCP / 未知工具是否进审批链（F03，默认 off）。 */
  otherApproval: "off" | "confirm" | "autoApprove";
  allowUnsafe: boolean;
  protectedGlobs: string[];
  bashDenyPatterns: string[];
  spoolDir: string;
  timeoutMs: number;
  maxBeforeBytes: number;
  locale: Locale;
}

/** 通用整数夹紧；非有限值回退 fallback。 */
function clampNumber(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}

/** 审批模式（C 层）：非法/旧值回退保守档；审批档不允许 workspace 覆盖。 */
export function readApprovalModes(config: ConfigReader): ApprovalModes {
  const write = appScopedGet<string>(config, "editApproval", "preview");
  const bash = appScopedGet<string>(config, "bashApproval", "deny-dangerous");
  const other = appScopedGet<string>(config, "otherApproval", "off");
  return {
    write:
      write === "perTool" || write === "autoApprove" || write === "auto" ? write : "preview",
    bash:
      bash === "confirm" || bash === "autoApprove" || bash === "auto" ? bash : "deny-dangerous",
    other: other === "confirm" || other === "autoApprove" ? other : "off",
  };
}

/** 立即生效的客户端设置（C 层）。 */
export function readClientSettings(config: ConfigReader): ChatState["settings"] {
  const notify = config.get<string>("notifyOnComplete", "unfocused");
  const layout = config.get<string>("extensionUiLayout", "auto");
  return {
    showThinking: config.get<boolean>("showThinking", true),
    streamingDefault: config.get<string>("streamingDefault", "steer") === "followUp" ? "followUp" : "steer",
    maxPromptImages: clampNumber(config.get<number>("maxPromptImages", 4), 1, 20, 4),
    sendKey: config.get<string>("sendKey", "enter") === "mod+enter" ? "mod+enter" : "enter",
    queueModifier: config.get<string>("queueModifier", "alt") === "mod" ? "mod" : "alt",
    notifyOnComplete: notify === "always" ? "always" : notify === "never" ? "never" : "unfocused",
    extensionUiLayout: layout === "inline" ? "inline" : layout === "drawer" ? "drawer" : "auto",
    drawerHeight: clampNumber(config.get<number>("drawerHeight", 45), 30, 80, 45),
    approval: readApprovalModes(config),
  };
}

/** 启动参数（只读，变更需重启 pi）。 */
export function readLaunchConfig(config: ConfigReader): LaunchConfig & { executablePath: string } {
  const thinking = config.get<string>("thinkingLevel", "");
  return {
    // 路径/执行类设置不允许 workspace 覆盖（T135）。
    executablePath: appScopedGet<string>(config, "executablePath", ""),
    provider: config.get<string>("provider", ""),
    model: config.get<string>("model", ""),
    thinkingLevel: (THINKING_LEVELS as readonly string[]).includes(thinking)
      ? (thinking as ThinkingLevelValue)
      : "",
    enabledModels: readStringArray(config.get<unknown>("enabledModels", [])),
    agentDir: appScopedGet<string>(config, "agentDir", ""),
    sessionDir: appScopedGet<string>(config, "sessionDir", ""),
    sessionPersistence: config.get<boolean>("sessionPersistence", true),
    extraArgs: readStringArray(appScopedGet<unknown>(config, "extraArgs", [])),
  };
}

/** 会影响 guard 配置文件的设置项（面板保存与配置变更监听共用一份清单）。 */
export const GUARD_SETTING_KEYS = [
  "editApproval",
  "bashApproval",
  "otherApproval",
  "protectedGlobs",
  "bashDenyPatterns",
  "allowUnsafe",
  "language",
] as const;

/** guard 配置；spoolDir 由宿主按 globalStorage 注入，locale 由宿主 currentLocale 传入。 */
export function readGuardSettings(config: ConfigReader, spoolDir: string, locale: Locale): GuardSettings {
  const edit = appScopedGet<string>(config, "editApproval", "preview");
  const bash = appScopedGet<string>(config, "bashApproval", "deny-dangerous");
  return {
    editApproval:
      edit === "auto" || edit === "perTool" || edit === "autoApprove" ? edit : "preview",
    bashApproval:
      bash === "confirm" || bash === "auto" || bash === "autoApprove" ? bash : "deny-dangerous",
    otherApproval: (() => {
      const other = appScopedGet<string>(config, "otherApproval", "off");
      return other === "confirm" || other === "autoApprove" ? other : "off";
    })(),
    allowUnsafe: appScopedGet<boolean>(config, "allowUnsafe", false),
    // 空数组 = 回到默认规则：这两项只能放宽，不能静默关掉（rpc-adapter.md §4.4）。
    protectedGlobs: withDefaults(
      appScopedGet<string[]>(config, "protectedGlobs", []),
      DEFAULT_PROTECTED_GLOBS,
    ),
    bashDenyPatterns: withDefaults(
      appScopedGet<string[]>(config, "bashDenyPatterns", []),
      DEFAULT_BASH_DENY_PATTERNS,
    ),
    spoolDir,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxBeforeBytes: DEFAULT_MAX_BEFORE_BYTES,
    locale,
  };
}

/** C 层输入限制（每次读取，改配置立即生效）。 */
export function readPromptLimits(config: ConfigReader): PromptLimits {
  return {
    maxSelectionLines: clampNumber(config.get<number>("maxSelectionLines", 400), 1, 5000, 400),
    maxImages: clampNumber(config.get<number>("maxPromptImages", 4), 1, 20, 4),
    maxImageBytes: 5 * 1024 * 1024,
  };
}

/** 空/全空白的配置数组回退默认规则；否则按用户给的来（可以放宽）。 */
function withDefaults(value: unknown, defaults: readonly string[]): string[] {
  const kept = readStringArray(value)
    .map((item) => item.trim())
    .filter(Boolean);
  return kept.length > 0 ? kept : [...defaults];
}

/** 配置值的字符串数组窄化：非数组/非字符串项直接丢弃（防止手改 settings.json 造成运行时抛错）。 */
function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
