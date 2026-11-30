/**
 * 数字与文案格式化，唯一实现（docs/status-surfaces.md §4）。
 * 组件不得自己写 `toFixed`，否则两处显示会漂移。
 */

/** token：≥1000 用 k，≥1e6 用 M，保留一位小数；非有限值显示 `—`。 */
export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${trimZero(value / 1_000_000)}M`;
  if (value >= 1000) return `${trimZero(value / 1000)}k`;
  return String(Math.round(value));
}

/** 费用：两位小数；非零但 <0.01 显示 `<0.01`；缺失显示 `—`。 */
export function formatCost(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "$0.00";
  if (value < 0.01) return "<$0.01";
  return `$${value.toFixed(2)}`;
}

/**
 * 上下文用量（输入框下方的图标旁）：`205k/1M`；缺失侧显示 `—`。
 */
export function formatContextUsage(
  used: number | null | undefined,
  window: number | null | undefined,
): string {
  const hasUsed = typeof used === "number" && Number.isFinite(used);
  const hasWindow = typeof window === "number" && Number.isFinite(window) && window > 0;
  if (!hasUsed && !hasWindow) return "—";
  if (!hasWindow) return formatTokens(used);
  return `${hasUsed ? formatTokens(used) : "—"}/${formatTokens(window)}`;
}

/** 百分比：整数；缺失显示 `—`（压缩后上下文占用为 null，不能冒充 0%）。 */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${Math.round(value)}%`;
}

/** 耗时：<1s 显示毫秒，否则一位小数秒。 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * 相对时间（status-surfaces.md §4）：刚刚 / N 分钟前 / N 小时前 / N 天前，>7 天显示日期。
 */
export function formatRelativeTime(
  timestamp: number,
  locale: "zh-CN" | "en",
  now: number = Date.now(),
): string {
  const diff = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  const text = (key: "time.justNow" | "time.minutesAgo" | "time.hoursAgo" | "time.daysAgo", count?: number): string => {
    const dict: Record<string, { "zh-CN": string; en: string }> = {
      "time.justNow": { "zh-CN": "刚刚", en: "just now" },
      "time.minutesAgo": { "zh-CN": "{count} 分钟前", en: "{count}m ago" },
      "time.hoursAgo": { "zh-CN": "{count} 小时前", en: "{count}h ago" },
      "time.daysAgo": { "zh-CN": "{count} 天前", en: "{count}d ago" },
    };
    const template = dict[key]?.[locale] ?? "";
    return template.replace("{count}", String(count ?? ""));
  };

  if (diff < minute) return text("time.justNow");
  if (diff < hour) return text("time.minutesAgo", Math.floor(diff / minute));
  if (diff < day) return text("time.hoursAgo", Math.floor(diff / hour));
  if (diff < 7 * day) return text("time.daysAgo", Math.floor(diff / day));
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** 文本截断：保留前 `limit` 个码点，超出时加标记（工具输出 200KB 上限）。 */
export function truncateText(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: text.slice(0, limit), truncated: true };
}

/** 去掉 `1.0` 这种多余的小数零，`1.2` 保持不变。 */
function trimZero(value: number): string {
  const fixed = value.toFixed(1);
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
}
