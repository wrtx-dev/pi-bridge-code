/**
 * 审批账本：记录"哪些文件已应用、哪些是新建、每个 toolCall 的审批结果"。
 *
 * 从 host.ts 拆出（review P2-5）：这里只做状态与 git 撤销编排，文件读取与
 * git 命令全部走端口，便于用临时仓库做集成测试。
 */
import { PROPOSAL_TITLE_PREFIX } from "../../shared/protocol";

export type ApprovalMark = "applied" | "rejected" | "auto";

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

  /** Apply/Apply all 后记录提案文件；读取失败时保持原状。 */
  async rememberProposal(toolCallId: string): Promise<void> {
    const detail = await this.ports.readProposal(toolCallId);
    if (!detail) return;
    for (const file of detail.files) {
      if (file.existed) this.applied.add(file.path);
      else this.created.add(file.path);
    }
    this.emit();
  }

  /** auto 模式没有提案，只能按 git 是否跟踪决定归入 restore 还是 clean。 */
  async recordAuto(path: string): Promise<void> {
    if (await this.ports.isTracked(path)) this.applied.add(path);
    else this.created.add(path);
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
