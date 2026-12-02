/**
 * 设置面板的数据模型（docs/settings-mapping.md）。
 *
 * 面板只负责转发意图，真正的读写由宿主用 `workspace.getConfiguration` 完成；
 * 这里保持纯函数，便于单测分组与类型。
 */
import { t } from "../../shared/i18n";
import type { ChatState, Locale } from "../../shared/protocol";

export type SettingLayer = "C" | "L1" | "L2" | "L3";
export type SettingKind = "boolean" | "number" | "string" | "enum" | "stringArray";

export interface SettingOption {
  value: string;
  label: string;
}

export interface SettingField {
  key: string;
  layer: SettingLayer;
  kind: SettingKind;
  value: string | number | boolean | string[];
  options?: SettingOption[];
  /** L1 由其他界面控制时给出提示。 */
  hint?: string;
  readOnly?: boolean;
}

export interface SettingsGroup {
  title: string;
  fields: SettingField[];
}

/** 配置读取端口；宿主传 `workspace.getConfiguration("piBridge").get`。 */
export interface ConfigReader {
  get<T>(key: string, fallback: T): T;
}

/** 审批 / 运行策略（C 层，立即生效）。 */
function approvalFields(read: ConfigReader, locale: Locale): SettingField[] {
  return [
    {
      key: "editApproval",
      layer: "C",
      kind: "enum",
      options: [
        { value: "preview", label: t(locale, "settings.editApproval.preview") },
        { value: "perTool", label: t(locale, "settings.editApproval.perTool") },
        { value: "auto", label: t(locale, "settings.editApproval.auto") },
      ],
      value: read.get("editApproval", "preview"),
    },
    {
      key: "bashApproval",
      layer: "C",
      kind: "enum",
      options: [
        { value: "deny-dangerous", label: t(locale, "settings.bashApproval.deny") },
        { value: "confirm", label: t(locale, "settings.bashApproval.confirm") },
        { value: "auto", label: t(locale, "settings.bashApproval.auto") },
      ],
      value: read.get("bashApproval", "deny-dangerous"),
    },
    {
      key: "otherApproval",
      layer: "C",
      kind: "enum",
      options: [
        { value: "off", label: t(locale, "settings.otherApproval.off") },
        { value: "confirm", label: t(locale, "settings.otherApproval.confirm") },
      ],
      value: read.get("otherApproval", "off"),
    },
    {
      key: "autoApproveWrite",
      layer: "C",
      kind: "boolean",
      value: read.get<boolean>("autoApproveWrite", false),
      hint: t(locale, "settings.autoApprove.hint"),
    },
    { key: "autoApproveBash", layer: "C", kind: "boolean", value: read.get<boolean>("autoApproveBash", false) },
    { key: "autoApproveOther", layer: "C", kind: "boolean", value: read.get<boolean>("autoApproveOther", false) },
    { key: "allowUnsafe", layer: "C", kind: "boolean", value: read.get("allowUnsafe", false) },
    { key: "autoOpenDiffPanel", layer: "C", kind: "boolean", value: read.get("autoOpenDiffPanel", true) },
  ];
}

/** 交互与上下文（C 层）。 */
function interactionFields(read: ConfigReader, locale: Locale): SettingField[] {
  return [
    {
      key: "streamingDefault",
      layer: "C",
      kind: "enum",
      options: [
        { value: "steer", label: t(locale, "settings.streaming.steer") },
        { value: "followUp", label: t(locale, "settings.streaming.followUp") },
      ],
      value: read.get("streamingDefault", "steer"),
    },
    {
      key: "queueModifier",
      layer: "C",
      kind: "enum",
      options: [
        { value: "alt", label: t(locale, "settings.queueModifier.alt") },
        { value: "mod", label: t(locale, "settings.queueModifier.mod") },
      ],
      value: read.get("queueModifier", "alt"),
      hint: t(locale, "settings.queueModifier.hint"),
    },
    {
      key: "language",
      layer: "C",
      kind: "enum",
      options: [
        { value: "auto", label: "auto" },
        { value: "zh-CN", label: "简体中文" },
        { value: "en", label: "English" },
      ],
      value: read.get("language", "auto"),
    },
    { key: "showThinking", layer: "C", kind: "boolean", value: read.get("showThinking", true) },
    { key: "maxToolOutputLines", layer: "C", kind: "number", value: read.get("maxToolOutputLines", 8) },
    { key: "maxSelectionLines", layer: "C", kind: "number", value: read.get("maxSelectionLines", 400) },
    { key: "maxPromptImages", layer: "C", kind: "number", value: read.get("maxPromptImages", 4) },
    { key: "dialogTimeoutMs", layer: "C", kind: "number", value: read.get("dialogTimeoutMs", 0) },
    { key: "extensionUiNotices", layer: "C", kind: "boolean", value: read.get("extensionUiNotices", true) },
  ];
}

/** 启动参数（L2，改完需重启 pi）。 */
function launchFields(read: ConfigReader, locale: Locale): SettingField[] {
  return [
    { key: "executablePath", layer: "L2", kind: "string", value: read.get("executablePath", "") },
    { key: "provider", layer: "L2", kind: "string", value: read.get("provider", "") },
    { key: "model", layer: "L2", kind: "string", value: read.get("model", "") },
    {
      key: "thinkingLevel",
      layer: "L2",
      kind: "enum",
      options: ["", "off", "minimal", "low", "medium", "high", "xhigh", "max"].map((value) => ({
        value,
        label: value || t(locale, "settings.followPi"),
      })),
      value: read.get("thinkingLevel", ""),
    },
    { key: "enabledModels", layer: "L2", kind: "stringArray", value: read.get("enabledModels", []) },
    { key: "agentDir", layer: "L2", kind: "string", value: read.get("agentDir", "") },
    { key: "sessionPersistence", layer: "L2", kind: "boolean", value: read.get("sessionPersistence", true) },
    { key: "extraArgs", layer: "L2", kind: "stringArray", value: read.get("extraArgs", []) },
    { key: "subagentTimeoutMs", layer: "L2", kind: "number", value: read.get("subagentTimeoutMs", 120000) },
    {
      key: "goalEnabled",
      layer: "L2",
      kind: "boolean",
      value: read.get("goalEnabled", false),
      hint: t(locale, "settings.goalEnabled.hint"),
    },
    {
      key: "subagentEnabled",
      layer: "L2",
      kind: "boolean",
      value: read.get("subagentEnabled", false),
      hint: t(locale, "settings.subagentEnabled.hint"),
    },
  ];
}

/** 组装面板数据；模型/thinking 只读指向输入区，队列模式可直接改（L1）。 */
export function buildSettingsGroups(
  read: ConfigReader,
  locale: Locale,
  modes: ChatState["modes"] = { steering: "one-at-a-time", followUp: "one-at-a-time" },
  automation: ChatState["automation"] = { autoCompaction: null, autoRetry: true },
): SettingsGroup[] {
  const modeOptions = [
    { value: "one-at-a-time", label: t(locale, "settings.mode.one") },
    { value: "all", label: t(locale, "settings.mode.all") },
  ];

  return [
    { title: t(locale, "settings.group.approval"), fields: approvalFields(read, locale) },
    { title: t(locale, "settings.group.interaction"), fields: interactionFields(read, locale) },
    {
      title: t(locale, "settings.group.launch"),
      fields: launchFields(read, locale),
    },
    {
      title: t(locale, "settings.group.modes"),
      fields: [
        { key: "steeringMode", layer: "L1", kind: "enum", options: modeOptions, value: modes.steering },
        { key: "followUpMode", layer: "L1", kind: "enum", options: modeOptions, value: modes.followUp },
        {
          key: "autoCompaction",
          layer: "L1",
          kind: "boolean",
          value: automation.autoCompaction === true,
        },
        { key: "autoRetry", layer: "L1", kind: "boolean", value: automation.autoRetry },
      ],
    },
    {
      title: t(locale, "settings.group.runtime"),
      fields: [
        {
          key: "l1Note",
          layer: "L1",
          kind: "string",
          value: "",
          readOnly: true,
          hint: t(locale, "settings.l1Hint"),
        },
      ],
    },
    {
      title: t(locale, "settings.group.l3"),
      fields: [
        {
          key: "piSettings",
          layer: "L3",
          kind: "string",
          value: "",
          readOnly: true,
          hint: t(locale, "settings.l3Hint"),
        },
      ],
    },
  ];
}

/** 只允许面板写这两层的键；L1/L3 不允许通过面板写。 */
export function writableKeys(groups: readonly SettingsGroup[]): Map<string, SettingField> {
  const map = new Map<string, SettingField>();
  for (const group of groups) {
    for (const field of group.fields) {
      if (field.layer === "C" || field.layer === "L2") map.set(field.key, field);
    }
  }
  return map;
}

/**
 * 是否是"配置项没注册"的写入错误。
 *
 * 典型场景：扩展刚安装/更新，窗口的配置注册表还是旧的，`config.update` 会抛
 * "没有注册配置 piBridge.xxx" / "is not a registered configuration"。
 * 这不是用户操作错误，重载窗口即可；界面应给出可操作的提示而不是原始报错。
 */
export function isUnregisteredSettingError(message: string): boolean {
  return /没有注册配置|not a registered configuration|is not registered/i.test(message);
}
