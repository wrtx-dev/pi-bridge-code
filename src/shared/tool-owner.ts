/**
 * `-e` 工具 shim 共用的"同名工具归属"判断。
 *
 * pi（**1.7.0 与 1.8.0 一样**）在 **加载阶段**把"两个扩展注册同名工具"当致命错误：
 * `resource-loader` 产出 conflict 诊断 → `main.js` 直接 `exit(1)`，客户端只能看到
 * 一直"正在连接"。运行期同名只是 first-wins；而用户完全可能自己装了提供同名工具的
 * 扩展（例如自研 `pi_subagents` 也注册 `pi_subagent`）。
 *
 * 所以约定：**shim 不在 load 阶段注册工具**，改到 `session_start` / 首轮前；
 * 注册前用本模块判断名字是否已被**别的扩展**占用，是则让位（对方的工具照常可用）。
 *
 * 判断依据是 `ToolInfo.sourceInfo.path` 的 **basename**：`endsWith` 会把
 * `my-pi-bridge-agent.js` 误认成自己；basename 判等不会（`/` 与 `\` 都算分隔符）。
 */

/** `getAllTools()` 条目里我们用到的最小结构。 */
export interface ToolOwnerEntry {
  name?: unknown;
  sourceInfo?: { path?: unknown };
}

/** 路径的最后一段（兼容 `/` 与 `\`）。 */
function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

/** 同名工具的归属状态：absent=表里没有；self=自己注册的；foreign=别的扩展；unknown=有条目但拿不到路径。 */
export type ToolOwnerState = "absent" | "self" | "foreign" | "unknown";

/** 判定某个工具名当前由谁提供（不依赖调用方是否注册过）。 */
export function toolOwnerState(
  tools: ReadonlyArray<ToolOwnerEntry> | undefined,
  name: string,
  ownBundle: string,
): ToolOwnerState {
  if (!tools || tools.length === 0) return "absent";
  const found = tools.find((tool) => tool?.name === name);
  if (!found) return "absent";
  const path = found.sourceInfo?.path;
  if (typeof path !== "string" || path.length === 0) return "unknown";
  return baseName(path) === ownBundle ? "self" : "foreign";
}

/**
 * 这个工具是不是已经由**别的**扩展提供。
 *
 * 拿不到 `sourceInfo.path`（字段不存在/非字符串/空）时默认按“已占用”处理（安全侧，T142）：
 * 让位的代价是少一个工具提供者；猜错的代价是 pi 在加载期被同名冲突直接杀掉（T132）。
 * `assumeUnknownIsSelf` 只给“本 shim 已成功注册过该工具”的调用方用（旧版 pi 的条目可能无路径）；
 * 有条目且带路径时仍按 basename 判定，不因曾注册过就免检（T142 复审）。
 *
 * @param tools `pi.getAllTools()` 的结果；旧版 pi 缺失时传 `undefined`
 * @param name 要检查的工具名
 * @param ownBundle 本 shim 的 bundle 文件名（由 `ownBundleName()` 取得）
 * @param assumeUnknownIsSelf 拿不到路径时是否按“自己”处理（仅已注册过自己的工具时为 true）
 */
export function toolOwnedByOtherExtension(
  tools: ReadonlyArray<ToolOwnerEntry> | undefined,
  name: string,
  ownBundle: string,
  assumeUnknownIsSelf = false,
): boolean {
  const state = toolOwnerState(tools, name, ownBundle);
  if (state === "foreign") return true;
  if (state === "unknown") return !assumeUnknownIsSelf;
  return false;
}

/** 构建期注入的产物文件名；源码直跑/单测里未定义。 */
declare const __PI_BRIDGE_SHIM_BUNDLE__: string | undefined;

/**
 * 本 shim 的产物文件名：构建期由 `scripts/build-extension.mjs` 用 define 注入（T142）。
 * 未注入时（单测/源码直跑）回退到 `SHIM_BUNDLES`，保证测试与旧行为一致。
 */
export function ownBundleName(shim: keyof typeof SHIM_BUNDLES): string {
  return typeof __PI_BRIDGE_SHIM_BUNDLE__ === "string" && __PI_BRIDGE_SHIM_BUNDLE__.length > 0
    ? __PI_BRIDGE_SHIM_BUNDLE__
    : SHIM_BUNDLES[shim];
}

/** shim 里识别自己的 bundle 名（构建产物名固定，见 `scripts/build-extension.mjs`）。 */
export const SHIM_BUNDLES = {
  agent: "pi-bridge-agent.js",
  vscode: "pi-bridge-vscode.js",
  ask: "pi-bridge-ask.js",
} as const;
