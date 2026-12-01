/**
 * 自动批复判定（D23，参考 Cline 的 auto-approve）。
 *
 * 只做两件事：把提案归到 `write` / `bash` / `other` 三档，再按策略决定是否放行。
 * 真正的回包由 `DialogBridge` 走用户点 Apply 的同一条路径，因此 diff、撤销、审计全部保留。
 *
 * 硬约束（`docs/rpc-adapter.md §4.5`）：
 * - 只处理带 `proposal` 的 `select`，普通扩展对话框（confirm/input/editor）永不自动批复；
 * - 绝不自动回 `Reject`；
 * - guard 的硬拦截发生在提案之前，自动批复看不到被拦的调用。
 */
import { PROPOSAL_TITLE_PREFIX, type AutoApprovePolicy, type DialogRequest } from "../../shared/protocol";

export type AutoApproveCategory = "write" | "bash" | "other";

/** 写入类工具：guard 会生成带文件 diff 的提案。 */
const WRITE_TOOLS = new Set(["edit", "write"]);

/** 把工具名归到策略档；未知工具走 `other`。 */
export function autoApproveCategory(toolName: string): AutoApproveCategory {
  if (WRITE_TOOLS.has(toolName)) return "write";
  if (toolName === "bash") return "bash";
  return "other";
}

/**
 * 该请求是否应当被自动批复。
 *
 * @param policy 当前策略（每次调用重读，改配置立即生效）
 */
export function shouldAutoApprove(request: DialogRequest, policy: AutoApprovePolicy): boolean {
  // 只有"写盘/命令提案"可以被自动批复；扩展随手问的问题必须有真人回答。
  if (request.method !== "select" || !request.proposal) return false;
  // 危险命令的审批选项是「运行 / 编辑后运行 / 拒绝」，没有 Apply；
  // 自动批复也不能替用户按下不可逆操作，所以带命中规则的提案一律等真人（T25）。
  if (request.proposal.reason) return false;
  const category = autoApproveCategory(request.proposal.toolName);
  return policy[category] === true;
}

/**
 * 需要自动批复时返回 `toolCallId`，否则返回 `null`。
 *
 * 宿主拿到 id 后先把账本标成 `auto` 并登记撤销文件，再由桥回 Apply——
 * 顺序不能反：回包之后工具的 `tool_execution_end` 会立刻来取这份账本。
 */
export function planAutoApproval(request: DialogRequest, policy: AutoApprovePolicy): string | null {
  if (!shouldAutoApprove(request, policy)) return null;
  if (!request.title.startsWith(PROPOSAL_TITLE_PREFIX)) return null;
  const toolCallId = request.title.slice(PROPOSAL_TITLE_PREFIX.length);
  return toolCallId.length > 0 ? toolCallId : null;
}
