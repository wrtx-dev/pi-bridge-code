/**
 * 系统通知策略（完成通知）。
 *
 * 与 `docs/settings-mapping.md` 的 `piBridge.notifyOnComplete` 对应：
 * `never` 不通知、`unfocused` 仅窗口失焦时通知、`always` 总是通知。
 */
import type { ChatState } from "../../shared/protocol";

/** 完成通知档位。 */
export type NotifyPolicy = ChatState["settings"]["notifyOnComplete"];

/**
 * 是否按策略发系统通知。
 *
 * @param policy 完成通知策略
 * @param focused 窗口当前是否聚焦
 */
export function shouldNotify(policy: NotifyPolicy, focused: boolean): boolean {
  if (policy === "never") return false;
  if (policy === "unfocused" && focused) return false;
  return true;
}

/**
 * `agent_settled` 的通用"pi 已完成"通知是否该发。
 *
 * 目标进行中时不发：每轮 settle 都会弹一条（50 轮就 50 次，T201），
 * 目标结束/暂停时由目标自己的通知接管。
 *
 * @param policy 完成通知策略
 * @param focused 窗口当前是否聚焦
 * @param goalActive 当前目标是否处于 active
 */
export function shouldNotifyComplete(policy: NotifyPolicy, focused: boolean, goalActive: boolean): boolean {
  if (goalActive) return false;
  return shouldNotify(policy, focused);
}
