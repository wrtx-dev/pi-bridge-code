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

/**
 * 这个工具是不是已经由**别的**扩展提供。
 *
 * @param tools `pi.getAllTools()` 的结果；旧版 pi 缺失时传 `undefined`
 * @param name 要检查的工具名
 * @param ownBundle 本 shim 的 bundle 文件名（如 `pi-bridge-agent.js`）
 */
export function toolOwnedByOtherExtension(
  tools: ReadonlyArray<ToolOwnerEntry> | undefined,
  name: string,
  ownBundle: string,
): boolean {
  if (!tools || tools.length === 0) return false;
  const found = tools.find((tool) => tool?.name === name);
  const path = found?.sourceInfo?.path;
  if (typeof path !== "string" || path.length === 0) return false;
  return baseName(path) !== ownBundle;
}

/** shim 里识别自己的 bundle 名（构建产物名固定，见 `scripts/build-extension.mjs`）。 */
export const SHIM_BUNDLES = {
  agent: "pi-bridge-agent.js",
  vscode: "pi-bridge-vscode.js",
  ask: "pi-bridge-ask.js",
} as const;
