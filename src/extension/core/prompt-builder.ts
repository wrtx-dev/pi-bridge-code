/**
 * 把输入框文本 + 上下文 pill 组装成 `prompt` 载荷。
 *
 * 规则（docs/architecture.md §6.1）：
 * - 选区用 fenced code block + `path=` / `lines=` 元信息，不内联成 `@`
 * - `@` 引用保持在文本里，交给 pi 自己展开
 * - 图片单独走 `images`，与文本分开；超限时拒绝并给出可见提示
 */
import type { ComposerPill } from "../../shared/protocol";
import { isAllowedImageMime, normalizeImageBase64 } from "../../shared/image";
import type { ImagePayload } from "../rpc/client";

export interface PromptLimits {
  maxSelectionLines: number;
  maxImages: number;
  maxImageBytes: number;
}

export interface PromptWarning {
  reason: "selectionTruncated" | "imageTooMany" | "imageTooLarge" | "imageInvalid";
  /** 选区 label（selectionTruncated）或图片名（imageTooLarge/imageInvalid）。 */
  detail: string;
  /** 上限数值：行数或图片张数。 */
  limit: number;
}

export interface BuiltPrompt {
  message: string;
  images: ImagePayload[];
  /** 需要展示给用户的拒绝/截断原因（不静默丢弃）。 */
  warnings: PromptWarning[];
}

/** 围栏长度至少 3，并比内容里最长的连续反引号更长，避免提前闭合。 */
function fenceFor(code: string): string {
  // 用循环而不是 Math.max(...spread)：压缩过的 JS/Markdown 可能有一行几万个反引号片段，
  // 展开成参数会直接 RangeError。
  let longest = 0;
  for (const match of code.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** 选区 pill → 带路径与行号的代码块。 */
export function selectionBlock(pill: Extract<ComposerPill, { kind: "selection" }>, maxLines: number): {
  block: string;
  truncated: boolean;
} {
  const lines = pill.code.split("\n");
  const limited = lines.length > maxLines ? lines.slice(0, maxLines) : lines;
  const code = limited.join("\n");
  const fence = fenceFor(code);
  const header = `${fence}${pill.language || "text"} path=${pill.path} lines=${pill.startLine}-${pill.endLine}`;
  const suffix = lines.length > maxLines ? `\n… 已截断（剩余 ${lines.length - maxLines} 行未发送）` : "";
  return { block: `${header}\n${code}${suffix}\n${fence}`, truncated: lines.length > maxLines };
}

/**
 * 组装最终 prompt。
 *
 * @param text 用户输入的原文（`@path` 保持原样）
 * @param pills 输入框里的上下文 pill
 * @param limits 行数与图片上限（来自 C 层设置）
 */
export function buildPrompt(text: string, pills: readonly ComposerPill[], limits: PromptLimits): BuiltPrompt {
  const warnings: PromptWarning[] = [];
  const blocks: string[] = [];
  const images: ImagePayload[] = [];

  for (const pill of pills) {
    if (pill.kind === "selection") {
      const { block, truncated } = selectionBlock(pill, limits.maxSelectionLines);
      blocks.push(block);
      if (truncated) {
        warnings.push({
          reason: "selectionTruncated",
          detail: `${pill.path}:${pill.startLine}-${pill.endLine}`,
          limit: limits.maxSelectionLines,
        });
      }
      continue;
    }

    // 不信任 `pill.bytes`：按 base64 实际长度与 MIME 白名单校验（T150），并写入规范化后的数据。
    const normalized = isAllowedImageMime(pill.mimeType) ? normalizeImageBase64(pill.data) : null;
    if (!normalized) {
      warnings.push({ reason: "imageInvalid", detail: pill.name, limit: 0 });
      continue;
    }
    // 先判体积再判数量：一张超限的大图应提示"太大"，而不是笼统的"太多"。
    if (normalized.bytes > limits.maxImageBytes) {
      warnings.push({
        reason: "imageTooLarge",
        detail: pill.name,
        limit: Math.round(limits.maxImageBytes / 1024 / 1024),
      });
      continue;
    }
    if (images.length >= limits.maxImages) {
      warnings.push({ reason: "imageTooMany", detail: pill.name, limit: limits.maxImages });
      continue;
    }
    images.push({ type: "image", data: normalized.data, mimeType: pill.mimeType });
  }

  const trimmed = text.trim();
  const message = [...blocks, trimmed].filter((part) => part.length > 0).join("\n\n");
  return { message, images, warnings };
}
