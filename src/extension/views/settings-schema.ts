/**
 * 设置面板的数据模型（docs/settings-mapping.md）。
 *
 * 面板只负责转发意图，真正的读写由宿主用 `workspace.getConfiguration` 完成；
 * 这里保持纯函数，便于单测分组与类型。
 */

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
function approvalFields(read: ConfigReader): SettingField[] {
  return [
    {
      key: "editApproval",
      layer: "C",
      kind: "enum",
      options: [
        { value: "preview", label: "preview（先审后写）" },
        { value: "perTool", label: "perTool（逐次确认）" },
        { value: "auto", label: "auto（直接写）" },
      ],
      value: read.get("editApproval", "preview"),
    },
    {
      key: "bashApproval",
      layer: "C",
      kind: "enum",
      options: [
        { value: "deny-dangerous", label: "deny-dangerous（危险命令硬拦）" },
        { value: "confirm", label: "confirm（全部确认）" },
        { value: "auto", label: "auto（全放行）" },
      ],
      value: read.get("bashApproval", "deny-dangerous"),
    },
    { key: "allowUnsafe", layer: "C", kind: "boolean", value: read.get("allowUnsafe", false) },
    { key: "autoOpenDiffPanel", layer: "C", kind: "boolean", value: read.get("autoOpenDiffPanel", true) },
  ];
}

/** 交互与上下文（C 层）。 */
function interactionFields(read: ConfigReader): SettingField[] {
  return [
    {
      key: "streamingDefault",
      layer: "C",
      kind: "enum",
      options: [
        { value: "steer", label: "steer（插入引导）" },
        { value: "followUp", label: "followUp（排队后续）" },
      ],
      value: read.get("streamingDefault", "steer"),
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
function launchFields(read: ConfigReader): SettingField[] {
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
        label: value || "跟随 pi",
      })),
      value: read.get("thinkingLevel", ""),
    },
    { key: "enabledModels", layer: "L2", kind: "stringArray", value: read.get("enabledModels", []) },
    { key: "agentDir", layer: "L2", kind: "string", value: read.get("agentDir", "") },
    { key: "sessionPersistence", layer: "L2", kind: "boolean", value: read.get("sessionPersistence", true) },
    { key: "extraArgs", layer: "L2", kind: "stringArray", value: read.get("extraArgs", []) },
  ];
}

/** 组装面板数据；L1 只读展示（实际控件在输入区动作行）。 */
export function buildSettingsGroups(read: ConfigReader): SettingsGroup[] {
  return [
    { title: "审批与安全 (C)", fields: approvalFields(read) },
    { title: "交互与上下文 (C)", fields: interactionFields(read) },
    {
      title: "启动参数 (L2 · 需重启 pi)",
      fields: launchFields(read),
    },
    {
      title: "运行时 (L1 · 在输入区切换)",
      fields: [
        {
          key: "l1Note",
          layer: "L1",
          kind: "string",
          value: "",
          readOnly: true,
          hint: "模型与 thinking 在输入区动作行切换；队列模式由 pi 设置决定。",
        },
      ],
    },
    {
      title: "pi settings.json (L3 · 只读)",
      fields: [
        {
          key: "piSettings",
          layer: "L3",
          kind: "string",
          value: "",
          readOnly: true,
          hint: "compaction / retry / packages 等高级项由 pi 读取，面板只提供跳转。",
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
