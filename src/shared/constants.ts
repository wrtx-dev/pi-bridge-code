/** performance.md §1.3：pi 子进程 RSS 超过该值即提示重启会话。 */
export const RSS_WARN_BYTES = 1.5 * 1024 * 1024 * 1024;

/**
 * `/pi-goal` 自动消息的前缀（kickoff / 续跑）。
 *
 * pi RPC 没有 synthetic 通道，目标自己的提示词只能作为用户消息发送；界面靠这个前缀
 * 把它们折叠成一行，其它客户端与导出仍看到完整文本（诚实、可审计）。
 */
export const GOAL_MARKER = "[[pi-goal]]";
