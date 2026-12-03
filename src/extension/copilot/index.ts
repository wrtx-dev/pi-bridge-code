/**
 * Copilot Chat 集成入口：注册只读工具与 `@pi` 参与者。
 *
 * 设计约束（`docs/proposals/vscode-capabilities.md §5`）：
 * - 全部是可选的：宿主没有 `lm` / `chat` 时静默跳过，侧边栏不受影响；
 * - 一个组件失败不带走另一个，也不抛到 `activate()`；
 * - 只读：写盘与审批仍只在侧边栏（D3/D4/D11）。
 */
import type * as vscode from "vscode";
import type { Locale } from "../../shared/protocol";
import { registerPiParticipant } from "./participant";
import { registerCopilotTools } from "./tools";

/** 集成依赖的宿主能力（`host.ts` 注入）。 */
export interface CopilotIntegrationDeps {
  /** 写入 OutputChannel。 */
  log(line: string): void;
  /** `piBridge.subagentEnabled`。 */
  isSubagentEnabled(): boolean;
  /** 跑一次只读子代理（工具入口）。 */
  runSubagent(
    task: string,
    role: string | undefined,
    token: vscode.CancellationToken,
  ): Promise<{ status: string; output: string; error?: string }>;
  /** 跑一次只读 pi 并把文本增量交回去（参与者入口）。 */
  runReadOnly(
    prompt: string,
    options: { onDelta(text: string): void; token: vscode.CancellationToken },
  ): Promise<{ status: string; text: string; error?: string }>;
  /** 把同一句话送回侧边栏输入框。 */
  continueInSidebar(prompt: string): void;
  /** 当前语言。 */
  getLocale(): Locale;
}

/**
 * 注册 Copilot 集成的全部部件。
 *
 * @param deps 宿主注入的能力
 * @returns 统一 dispose 的句柄（可重复 dispose）
 */
export function registerCopilotIntegration(deps: CopilotIntegrationDeps): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];
  let disposed = false;

  const safely = (name: string, run: () => void): void => {
    try {
      run();
    } catch (error) {
      // 逆向通道是附加能力：失败只记日志，绝不阻塞扩展激活。
      const reason = error instanceof Error ? error.message : String(error);
      deps.log(`[copilot] ${name} 注册失败: ${reason}`);
    }
  };

  safely("tools", () => {
    disposables.push(
      ...registerCopilotTools({
        log: deps.log,
        isSubagentEnabled: deps.isSubagentEnabled,
        runSubagent: deps.runSubagent,
      }),
    );
  });

  safely("participant", () => {
    const participant = registerPiParticipant({
      log: deps.log,
      runReadOnly: deps.runReadOnly,
      continueInSidebar: deps.continueInSidebar,
      getLocale: deps.getLocale,
    });
    if (participant) disposables.push(participant);
  });

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const disposable of disposables) {
        try {
          disposable.dispose();
        } catch {
          // 释放阶段不抛错：一个坏 dispose 不该拦住其余部件。
        }
      }
      disposables.length = 0;
    },
  };
}
