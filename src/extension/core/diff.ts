/**
 * 行级 unified diff：给审批面板与工具卡片用（计算在 Node 侧，不放进 webview）。
 *
 * 只处理行级替换；不做字符级 diff——审批需要的是"哪几行变了"，不是最小编辑脚本。
 * 超过行数上限直接返回 `tooLarge`，让 UI 提示"文件过大，未计算 diff"，
 * 而不是在审批路径上做几十万格的 DP。
 */

export type DiffLineKind = "context" | "add" | "del";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** 旧文件行号（add 没有）。 */
  oldLine: number | null;
  /** 新文件行号（del 没有）。 */
  newLine: number | null;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffResult {
  hunks: DiffHunk[];
  tooLarge?: boolean;
}

/**
 * 行数上限：4000 行时 4000×4000 DP 会同步阻塞 160ms、分配 ~64MB，
 * 违反 performance.md §1.2 的 50ms 单次阻塞预算；1200 行时远低于阈值。
 */
const MAX_DIFF_LINES = 1200;

/** 把文本切成行；空文本视为零行，末尾换行不额外产生空行。 */
export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * 计算 unified diff（合并相邻变更，间隔超过 `context` 行时折叠成多个 hunk）。
 *
 * @param context 每个 hunk 前后保留的上下文行数
 */
export function computeDiff(before: string, after: string, context = 3): DiffResult {
  const a = splitLines(before);
  const b = splitLines(after);

  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    return { hunks: [], tooLarge: true };
  }

  // LCS 长度表：用 Uint32Array 保证大文件也不会变成稀疏数组。
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }

  // 回溯成操作序列（oldLine/newLine 从 1 开始）。
  const ops: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: "context", text: a[i] ?? "", oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
      continue;
    }
    if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      ops.push({ kind: "del", text: a[i] ?? "", oldLine: i + 1, newLine: null });
      i += 1;
    } else {
      ops.push({ kind: "add", text: b[j] ?? "", oldLine: null, newLine: j + 1 });
      j += 1;
    }
  }
  while (i < a.length) {
    ops.push({ kind: "del", text: a[i] ?? "", oldLine: i + 1, newLine: null });
    i += 1;
  }
  while (j < b.length) {
    ops.push({ kind: "add", text: b[j] ?? "", oldLine: null, newLine: j + 1 });
    j += 1;
  }

  return { hunks: groupIntoHunks(ops, context) };
}

/** 把操作序列分组：变更行 + 前后 context；相隔较远的变更拆成多个 hunk。 */
function groupIntoHunks(ops: readonly DiffLine[], context: number): DiffHunk[] {
  const changed = ops.map((op, index) => (op.kind === "context" ? -1 : index)).filter((index) => index >= 0);
  if (changed.length === 0) return [];

  const ranges: Array<[number, number]> = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  return ranges.map(([start, end]) => {
    const slice = ops.slice(start, end);
    const oldLines = slice.filter((line) => line.kind !== "add");
    const newLines = slice.filter((line) => line.kind !== "del");
    return {
      oldStart: oldLines[0]?.oldLine ?? 0,
      oldLines: oldLines.length,
      newStart: newLines[0]?.newLine ?? 0,
      newLines: newLines.length,
      lines: slice,
    };
  });
}

/** 提案里的一个文件（`before` 为 null 表示新建，`after` 为 null 表示算不出来）。 */
export interface ProposalDiffInput {
  path: string;
  existed: boolean;
  before: string | null;
  after: string | null;
  truncated?: boolean;
}

/** 渲染层需要的最小形状（与 `views/diff-panel-html` 的 DiffFileView 对齐，避免 core → views 依赖）。 */
export interface ProposalDiffFile {
  path: string;
  hunks: DiffHunk[];
  tooLarge?: boolean;
  truncated?: boolean;
  /** 原文件过大未读入（before 缺失），但 after 已知：展示新增内容并提示删除行不可见（T139）。 */
  beforeTruncated?: boolean;
}

/**
 * 把提案文件换算成可渲染的 diff。
 *
 * 新建文件（`existed=false`、`before=null`）要把 before 当成空串，否则会被误判成
 * "无法显示 diff"——那样用户审批新建文件时看到的是"已截断"，而实际内容一条都没展示（F01）。
 */
export function diffFileFromProposal(file: ProposalDiffInput): ProposalDiffFile {
  // after 算不出来才是「无法显示 diff」；before 缺失但 after 已知（write 到超大文件）仍展示待写入内容。
  if (file.after === null) {
    return { path: file.path, hunks: [], truncated: true };
  }
  const before = file.before ?? "";
  const diff = computeDiff(before, file.after);
  return {
    path: file.path,
    hunks: diff.hunks,
    ...(diff.tooLarge ? { tooLarge: true } : {}),
    // 只有 before 真的缺失时才是“原文件过大未读入”；before 可读却带 truncated 不算（语义固定）。
    ...(file.truncated && file.before === null ? { beforeTruncated: true } : {}),
  };
}
