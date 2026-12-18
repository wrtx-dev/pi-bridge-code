/**
 * 审批账本：记录"哪些文件已应用、哪些是新建、每个 toolCall 的审批结果"。
 *
 * 从 host.ts 拆出（review P2-5）：这里只做状态与 git 撤销编排，文件读取与
 * git 命令全部走端口，便于用临时仓库做集成测试。
 */
import { PROPOSAL_TITLE_PREFIX } from "../../shared/protocol";

export type ApprovalMark = "applied" | "approved" | "rejected" | "auto";

/**
 * 把审批回包里的选项值映射成卡片标记。
 *
 * 危险 shell 的"允许"是 `Run` / `Run anyway`，不是 `Apply`；以前把它们统一当拒绝，
 * 结果命令执行了、卡片却显示"已拒绝"。无法识别的值返回 null（不改标记）。
 */
export function classifyApprovalAnswer(answer: string): ApprovalMark | null {
  // 归一化：选项值虽然由 guard 定义，但大小写/首尾空白漂移不该让账本静默失记。
  const value = answer.trim().toLowerCase();
  if (value === "apply" || value === "apply all") return "applied";
  if (value === "run" || value === "run anyway") return "approved";
  if (value.startsWith("reject")) return "rejected";
  return null;
}

/**
 * 结合提案内容得到卡片标记。
 *
 * shell 审批也写提案（`files` 为空），它的"允许"是 Apply 或 Run，但卡片文案应该是
 * "已批准"而不是"已应用"。
 */
export function approvalMarkFor(answer: string, fileCount: number): ApprovalMark | null {
  const mark = classifyApprovalAnswer(answer);
  return mark === "applied" && fileCount === 0 ? "approved" : mark;
}

/** 提案里的文件：`existed=false` 表示 agent 新建，撤销要用 git clean。 */
export interface ApprovalFile {
  path: string;
  existed: boolean;
}

export interface ApprovalLedgerPorts {
  /** 读取提案完整信息；缺失/损坏返回 null。 */
  readProposal(toolCallId: string): Promise<{ files: readonly ApprovalFile[] } | null>;
  /** auto 模式判断路径是否被 git 跟踪。 */
  isTracked(path: string): Promise<boolean>;
  /** 撤销已跟踪文件的修改。 */
  restore(paths: readonly string[]): Promise<number>;
  /** 删除新建的未跟踪文件。 */
  clean(paths: readonly string[]): Promise<number>;
  /** 撤销集合大小变化（宿主据此更新状态行）。 */
  onChange(count: number): void;
}

/** 从审批标题里取 toolCallId；不是提案标题时返回空串。 */
export function proposalToolCallId(title: string): string {
  return title.startsWith(PROPOSAL_TITLE_PREFIX) ? title.slice(PROPOSAL_TITLE_PREFIX.length) : "";
}

export class ApprovalLedger {
  private readonly applied = new Set<string>();
  private readonly created = new Set<string>();
  private readonly marks = new Map<string, ApprovalMark>();

  constructor(private readonly ports: ApprovalLedgerPorts) {}

  /** 可撤销文件数（已应用 + 新建）。 */
  get count(): number {
    return this.applied.size + this.created.size;
  }

  /** 是否有可撤销的文件变更（已应用或新建）。 */
  get hasChanges(): boolean {
    return this.count > 0;
  }

  /** 当前可撤销文件快照（测试与调试用）。 */
  snapshot(): { applied: string[]; created: string[] } {
    return { applied: [...this.applied], created: [...this.created] };
  }

  /** 记录某个 toolCall 的审批结果；工具结束时由宿主取走并标注卡片。 */
  mark(toolCallId: string, mark: ApprovalMark): void {
    if (toolCallId) this.marks.set(toolCallId, mark);
  }

  /** 取走审批结果（一次性），避免 map 无限增长。 */
  take(toolCallId: string): ApprovalMark | undefined {
    const mark = this.marks.get(toolCallId);
    if (mark !== undefined) this.marks.delete(toolCallId);
    return mark;
  }

  /**
   * Apply/Apply all 后记录提案文件；读取失败时保持原状。
   *
   * 只有 git 跟踪的已存在文件才能 `git restore`；"已存在但未跟踪"没有基线，
   * 放进 applied 会让 restore pathspec 失败，放进 created 会被 clean 删掉——两者都跳过。
   */
  async rememberProposal(toolCallId: string): Promise<void> {
    const detail = await this.ports.readProposal(toolCallId);
    if (!detail) return;
    for (const file of detail.files) {
      // 以 git 的实际状态为准：提案可能是旧/重复的，不能只信 existed。
      const tracked = await this.ports.isTracked(file.path);
      if (tracked) this.applied.add(file.path);
      else if (!file.existed) this.created.add(file.path);
      // 未跟踪且原本存在：没有基线可恢复，跳过（clean 会删文件）。
    }
    this.emit();
  }

  /**
   * auto 模式收尾：`existedBefore` 由提案（或调用方）给出。
   *
   * 未跟踪且原本存在 → 没有基线可恢复，不能进 created（否则撤销会 clean 删文件）；
   * 直接跳过，代价是这类写入不可回滚，比误删安全。
   */
  async recordAuto(path: string, existedBefore = true): Promise<void> {
    if (await this.ports.isTracked(path)) {
      this.applied.add(path);
      this.emit();
      return;
    }
    if (existedBefore) return;
    this.created.add(path);
    this.emit();
  }

  /**
   * 用 git 撤销全部记录。
   *
   * @returns 实际处理的路径数；失败时抛错且保留记录，用户可以重试。
   */
  async revert(): Promise<number> {
    if (!this.hasChanges) return 0;
    const applied = [...this.applied];
    const created = [...this.created];
    const count = (await this.ports.restore(applied)) + (await this.ports.clean(created));
    this.clear();
    return count;
  }

  /** 会话切换后彻底重置：文件集合与 pending marks 都不能跨会话。 */
  reset(): void {
    this.applied.clear();
    this.created.clear();
    this.marks.clear();
    this.emit();
  }

  /** 清空记录并通知宿主。 */
  clear(): void {
    this.applied.clear();
    this.created.clear();
    this.emit();
  }

  private emit(): void {
    this.ports.onChange(this.count);
  }
}
