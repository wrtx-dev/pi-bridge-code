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

export const TOOL_OUTPUT_LINES_MIN = 1;
export const TOOL_OUTPUT_LINES_MAX = 200;

/** 工具输出预览行数：夹紧到统一范围并取整。 */
export function clampToolOutputLines(value: number): number {
  return clampNumber(value, TOOL_OUTPUT_LINES_MIN, TOOL_OUTPUT_LINES_MAX, 8);
}

/** 通用整数夹紧；非有限值回退 fallback。 */
function clampNumber(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}

/** 审批模式（C 层）：非法/旧值回退保守档。 */
export function readApprovalModes(config: ConfigReader): ApprovalModes {
  const write = config.get<string>("editApproval", "preview");
  const bash = config.get<string>("bashApproval", "deny-dangerous");
  const other = config.get<string>("otherApproval", "off");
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
    maxToolOutputLines: clampToolOutputLines(config.get<number>("maxToolOutputLines", 8)),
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
    executablePath: config.get<string>("executablePath", ""),
    provider: config.get<string>("provider", ""),
    model: config.get<string>("model", ""),
    thinkingLevel: (THINKING_LEVELS as readonly string[]).includes(thinking)
      ? (thinking as ThinkingLevelValue)
      : "",
    enabledModels: config.get<string[]>("enabledModels", []),
    agentDir: config.get<string>("agentDir", ""),
    sessionDir: config.get<string>("sessionDir", ""),
    sessionPersistence: config.get<boolean>("sessionPersistence", true),
    extraArgs: config.get<string[]>("extraArgs", []),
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
  const edit = config.get<string>("editApproval", "preview");
  const bash = config.get<string>("bashApproval", "deny-dangerous");
  return {
    editApproval:
      edit === "auto" || edit === "perTool" || edit === "autoApprove" ? edit : "preview",
    bashApproval:
      bash === "confirm" || bash === "auto" || bash === "autoApprove" ? bash : "deny-dangerous",
    otherApproval: (() => {
      const other = config.get<string>("otherApproval", "off");
      return other === "confirm" || other === "autoApprove" ? other : "off";
    })(),
    allowUnsafe: config.get<boolean>("allowUnsafe", false),
    // 空数组 = 回到默认规则：这两项只能放宽，不能静默关掉（rpc-adapter.md §4.4）。
    protectedGlobs: withDefaults(config.get<string[]>("protectedGlobs", []), DEFAULT_PROTECTED_GLOBS),
    bashDenyPatterns: withDefaults(config.get<string[]>("bashDenyPatterns", []), DEFAULT_BASH_DENY_PATTERNS),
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
function withDefaults(value: readonly string[], defaults: readonly string[]): string[] {
  const kept = value.map((item) => item.trim()).filter(Boolean);
  return kept.length > 0 ? kept : [...defaults];
}
