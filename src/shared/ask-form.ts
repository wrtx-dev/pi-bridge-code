/**
 * Pi Bridge 问卷（`ask_questions` 工具）的线上编码。
 *
 * pi 的 RPC 只有 select/confirm/input，没有多问题表单；扩展把问题列表 JSON 塞进
 * `input` 标题，Pi Bridge 识别前缀后升级成表单卡片，回包仍是 `{ value }`（JSON 答案）。
 */
export const ASK_FORM_PREFIX = "pi-bridge:ask:";

export interface AskFormOption {
  label: string;
  description?: string;
}

export interface AskFormQuestion {
  id: string;
  question: string;
  header?: string;
  options: AskFormOption[];
  multiSelect?: boolean;
  /** 是否允许自由输入（选项之外的答案）。 */
  allowOther?: boolean;
}

/** 答案：单选为字符串，多选为字符串数组。 */
export type AskFormAnswers = Record<string, string | string[]>;

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;
const MAX_TEXT = 200;

function clip(value: unknown, limit = MAX_TEXT): string {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

/** 校验并收敛来自扩展的问卷（不可信输入）。 */
export function sanitizeAskQuestions(value: unknown): AskFormQuestion[] {
  if (!Array.isArray(value)) return [];
  const questions: AskFormQuestion[] = [];
  const ids = new Set<string>();
  const reserved = new Set(["__proto__", "prototype", "constructor"]);
  for (const item of value.slice(0, MAX_QUESTIONS)) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const id = clip(record.id, 64).trim();
    const question = clip(record.question).trim();
    if (!id || !question || reserved.has(id) || ids.has(id)) continue;
    ids.add(id);
    const labels = new Set<string>();
    const options = Array.isArray(record.options)
      ? record.options
          .slice(0, MAX_OPTIONS)
          .map((option) => {
            if (typeof option !== "object" || option === null) return null;
            const opt = option as Record<string, unknown>;
            const label = clip(opt.label).trim();
            if (!label || labels.has(label)) return null;
            labels.add(label);
            const description = clip(opt.description).trim();
            return { label, ...(description ? { description } : {}) };
          })
          .filter((option): option is AskFormOption => option !== null)
      : [];
    questions.push({
      id,
      question,
      ...(clip(record.header, 40).trim() ? { header: clip(record.header, 40).trim() } : {}),
      options,
      ...(record.multiSelect === true ? { multiSelect: true } : {}),
      ...(record.allowOther === true || options.length === 0 ? { allowOther: true } : {}),
    });
  }
  return questions;
}

/** 编码成 input 标题；第二条为可读摘要（日志里能看出是问卷）。 */
export function encodeAskForm(questions: readonly AskFormQuestion[]): string {
  return `${ASK_FORM_PREFIX}${JSON.stringify({ questions })}`;
}

/** 从 input 标题里解出问卷；不是本扩展的编码返回 null。 */
export function decodeAskForm(title: string): AskFormQuestion[] | null {
  if (!title.startsWith(ASK_FORM_PREFIX)) return null;
  try {
    const parsed = JSON.parse(title.slice(ASK_FORM_PREFIX.length)) as { questions?: unknown };
    const questions = sanitizeAskQuestions(parsed.questions);
    return questions.length > 0 ? questions : null;
  } catch {
    return null;
  }
}

/** 回包答案 JSON（空答案不写）。 */
export function encodeAskAnswers(answers: AskFormAnswers): string {
  return JSON.stringify(answers);
}
