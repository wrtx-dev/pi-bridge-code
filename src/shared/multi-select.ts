/**
 * 多选表单（`ask_user_question` 在 RPC 下的降级形态 ←→ checkbox 卡片）。
 *
 * 背景：pi 的 RPC 协议只有 `select`（单选）与 `input`（自由文本），没有多选。
 * `@juicesharp/rpiv-ask-user-question` 因此把多选题降级成一段 `input`：
 *
 * ```
 * title:       "[header]问题\n\n1. 选项 A — 说明\n2. 选项 B — 说明\n\n<一段操作说明>"
 * placeholder: "1,3; custom answer"
 * ```
 *
 * 让用户手打 "1,3" 体验很差，所以客户端在**识别到这条固定形态**时把它升级成 checkbox 表单；
 * 用户勾选后仍然拼回同样的字符串回包，扩展侧不需要任何改动（`docs/rpc-adapter.md §5.9`）。
 *
 * 识别门槛故意收得很窄：placeholder 必须完全等于扩展的常量，且 title 里有 ≥2 行连续编号选项。
 * 普通 `input` 不会被误判成多选。
 */
import type { MultiSelectOption } from "./protocol";

/** 扩展写死的 placeholder（不随语言变化），是识别多选降级的锚点。 */
const MULTI_SELECT_PLACEHOLDER = /^\s*\d+(\s*,\s*\d+)*\s*;\s*custom answer\s*$/i;

/** 选项行：`1. label — description`。 */
const OPTION_LINE = /^\s*(\d+)\.\s+(.+?)\s*$/;

/** 解析后的多选表单。 */
export interface MultiSelectForm {
  question: string;
  options: MultiSelectOption[];
  /** 扩展写在标题里的操作说明（可能为空）。 */
  instructions: string;
}

/** 把 `1. label — description` 拆成两段；没有 ` — ` 时整行都是 label。 */
function parseOptionLine(line: string): MultiSelectOption | null {
  const match = OPTION_LINE.exec(line);
  if (!match) return null;
  const label = match[2] ?? "";
  const separator = label.indexOf(" — ");
  if (separator === -1) return { label: label.trim() };
  const description = label.slice(separator + 3).trim();
  const head = label.slice(0, separator).trim();
  return description ? { label: head, description } : { label: head };
}

/**
 * 识别并解析多选降级请求；不是这个形态就返回 `null`（交给普通 `input` 卡片）。
 *
 * @param title `input` 的 title
 * @param placeholder `input` 的 placeholder
 */
export function parseMultiSelectRequest(title: string, placeholder?: string): MultiSelectForm | null {
  if (placeholder === undefined || !MULTI_SELECT_PLACEHOLDER.test(placeholder)) return null;

  // 选项是"编号从 1 连续递增的一整段行"。逐行扫描并允许选项之间夹空行：
  // 扩展用单个换行分隔，别处也可能用空行，两种都能吃到。
  const lines = title.split("\n");
  let bestStart = -1;
  let bestEnd = -1;
  let bestCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    if (!OPTION_LINE.test(lines[index] ?? "")) continue;

    let cursor = index;
    let expected = 1;
    let count = 0;
    while (cursor < lines.length) {
      const raw = lines[cursor] ?? "";
      if (raw.trim().length === 0) {
        // 选项之间允许空行；连续空行或结尾空行由外层 trim 处理。
        cursor += 1;
        continue;
      }
      const match = OPTION_LINE.exec(raw);
      if (!match || Number(match[1]) !== expected) break;
      expected += 1;
      count += 1;
      cursor += 1;
    }

    if (count > bestCount) {
      bestStart = index;
      bestEnd = cursor;
      bestCount = count;
    }
    // 吃进了选项才跳过；否则下一行继续（避免原地打转）。
    if (cursor > index) index = cursor - 1;
  }

  // 少于两行编号不算选项表：正文里恰好出现 "1." 的单行不该升级成表单。
  if (bestCount < 2) return null;

  const options = lines
    .slice(bestStart, bestEnd)
    .map(parseOptionLine)
    .filter((option): option is MultiSelectOption => option !== null);
  if (options.length < 2) return null;

  const question = lines.slice(0, bestStart).join("\n").trim();
  const instructions = lines
    .slice(bestEnd)
    .join("\n")
    .trim();
  return { question: question || title.trim(), options, instructions };
}

/**
 * 把勾选结果拼回扩展期望的字符串。
 *
 * @param selected 1-based 选项序号（升序保存）
 * @param custom 用户自己填的答案（可选）
 */
export function serializeMultiSelect(selected: readonly number[], custom: string): string {
  const numbers = [...new Set(selected)].sort((left, right) => left - right).join(",");
  const text = custom.trim();
  if (numbers.length === 0) return text;
  return text.length === 0 ? numbers : `${numbers}; ${text}`;
}
