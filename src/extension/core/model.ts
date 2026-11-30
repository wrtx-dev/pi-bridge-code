/**
 * pi 的模型 / 统计对象 → VM 的窄化映射。
 *
 * 这一层是升级 pi 时的缓冲垫：字段缺失或改名只在这里兜底，
 * 视图层永远拿到完整字段（docs/architecture.md §11.3 Normalizer）。
 */
import type { ModelInfo, SessionStats, ThinkingLevel } from "../../shared/protocol";
import { asObject, toThinkingLevel } from "../rpc/records";
import type { SessionStatsData } from "../rpc/client";

/** 读取数字，缺失时回退默认值。 */
function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 读取字符串，缺失时回退默认值。 */
function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/**
 * 模型对象映射；缺 `id` 或 `provider` 时返回 null（视为"未选择模型"）。
 */
export function toModelInfo(record: unknown): ModelInfo | null {
  const model = asObject(record);
  if (!model) return null;
  const id = str(model.id).trim();
  if (!id) return null;

  const cost = asObject(model.cost);
  return {
    id,
    name: str(model.name, id),
    provider: str(model.provider),
    contextWindow: num(model.contextWindow),
    maxTokens: num(model.maxTokens),
    reasoning: model.reasoning === true,
    cost: {
      input: num(cost?.input),
      output: num(cost?.output),
      cacheRead: num(cost?.cacheRead),
      cacheWrite: num(cost?.cacheWrite),
    },
  };
}

/**
 * 统计对象映射。
 *
 * `contextUsage` 在压缩后可能缺失或 `tokens/percent` 为 null，
 * 必须保留 null 而不是补 0（status-surfaces.md §2 #10）。
 */
export function toSessionStats(data: SessionStatsData): SessionStats | null {
  const tokens = asObject(data.tokens);
  const context = asObject(data.contextUsage);
  const hasTokens = tokens !== null;
  const hasContext = context !== null;
  if (!hasTokens && !hasContext) return null;

  return {
    tokens: {
      input: num(tokens?.input),
      output: num(tokens?.output),
      cacheRead: num(tokens?.cacheRead),
      cacheWrite: num(tokens?.cacheWrite),
      total: num(tokens?.total),
    },
    cost: num(data.cost),
    context: hasContext
      ? {
          tokens: typeof context.tokens === "number" ? context.tokens : null,
          contextWindow: num(context.contextWindow),
          percent: typeof context.percent === "number" ? context.percent : null,
        }
      : null,
    toolCalls: typeof data.toolCalls === "number" ? data.toolCalls : undefined,
  };
}

/** 把 `get_state.thinkingLevel` 收窄成等级；未知值返回 null。 */
export function toStateThinkingLevel(value: unknown): ThinkingLevel | null {
  return toThinkingLevel(value);
}
