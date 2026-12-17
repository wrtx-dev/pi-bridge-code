/**
 * 状态抽屉（status-surfaces.md §1 的「按需」层）：用户主动展开才显示。
 *
 * 只读取 `ChatState`，不发起任何 RPC；数字格式化统一走 shared/format。
 */
import type { ReactNode } from "react";
import { formatBytes, formatCost, formatPercent, formatTokens } from "../../shared/format";
import { RSS_WARN_BYTES } from "../../shared/constants";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

/** 一行 label/value。 */
function Row({ label, value, title }: { label: string; value: string; title?: string }): ReactNode {
  return (
    <div className={styles.statusRow}>
      <span className={styles.statusLabel}>{label}</span>
      <span className={styles.statusValue} title={title ?? value}>
        {value}
      </span>
    </div>
  );
}

export function StatusDrawer(): ReactNode {
  const open = useAppStore((store) => store.statusOpen);
  const state = useAppStore((store) => store.state);
  const t = useT();
  if (!open) return null;

  const { model, thinking, stats, process, capabilities, commands, counts } = state;
  // 自动批复策略（status-surfaces #26）：全关时显示"关闭"，避免三个破折号看不出含义。
  const approval = state.settings.approval;
  const modeLabel: Record<string, string> = {
    preview: t("approval.mode.preview"),
    perTool: t("approval.mode.perTool"),
    autoApprove: t("approval.mode.autoApprove"),
    auto: t("approval.mode.auto"),
    "deny-dangerous": t("approval.mode.deny"),
    confirm: t("approval.mode.confirm"),
    off: t("approval.mode.off"),
  };
  const autoValue = [
    `${t("drawer.autoApprove.write")} ${modeLabel[approval.write] ?? approval.write}`,
    `${t("drawer.autoApprove.bash")} ${modeLabel[approval.bash] ?? approval.bash}`,
    `${t("drawer.autoApprove.other")} ${modeLabel[approval.other] ?? approval.other}`,
  ].join(" · ");
  const tokenParts = stats
    ? `in ${formatTokens(stats.tokens.input)} · out ${formatTokens(stats.tokens.output)} · cache ${formatTokens(stats.tokens.cacheRead)}`
    : "—";

  return (
    <div className={styles.statusDrawer} aria-label={t("drawer.aria")}>
      <Row label={t("drawer.name")} value={state.identity.name ?? t("header.session.untitled")} />
      <Row label={t("drawer.session")} value={state.identity.sessionId ?? "—"} />
      <Row label={t("drawer.file")} value={state.identity.sessionFile ?? "—"} />
      <Row label={t("drawer.autoApprove")} value={autoValue} />
      <Row
        label={t("drawer.environment")}
        value={state.remoteName === null ? t("drawer.environment.local") : state.remoteName}
      />
      <Row label={t("drawer.messages")} value={`${counts.messages} · pending ${counts.pending}`} />

      <div className={styles.statusSection}>
        <Row label={t("drawer.model")} value={model ? `${model.provider}/${model.id}` : "—"} />
        <Row
          label={t("drawer.context")}
          value={model ? `${formatTokens(model.contextWindow)} · max ${formatTokens(model.maxTokens)}` : "—"}
        />
        <Row
          label={t("drawer.reasoning")}
          value={model ? (model.reasoning ? t("drawer.yes") : t("drawer.no")) : "—"}
        />
        <Row
          label={t("drawer.thinking")}
          value={`${thinking.current ?? "—"} · [${thinking.available.join(", ") || "—"}]`}
        />
      </div>

      <div className={styles.statusSection}>
        <Row label={t("drawer.tokens")} value={tokenParts} />
        <Row label={t("drawer.total")} value={formatTokens(stats?.tokens.total)} />
        <Row label={t("drawer.cost")} value={formatCost(stats?.cost)} />
        <Row label={t("drawer.usage")} value={formatPercent(stats?.context?.percent ?? null)} />
        <Row
          label={t("drawer.toolCalls")}
          value={stats?.toolCalls === undefined ? "—" : String(stats.toolCalls)}
        />
      </div>

      <div className={styles.statusSection}>
        <Row label={t("drawer.pid")} value={process.pid === null ? "—" : String(process.pid)} />
        <Row label={t("drawer.restarts")} value={String(process.restarts)} />
        {process.rssBytes === null || process.rssBytes === undefined ? null : (
          <div className={styles.statusRow}>
            <span className={styles.statusLabel}>{t("drawer.rss")}</span>
            <span className={styles.statusValue}>
              {formatBytes(process.rssBytes)}
              {process.rssBytes >= RSS_WARN_BYTES ? (
                <>
                  {" ⚠ "}
                  <button
                    type="button"
                    className={styles.bannerLink}
                    title={t("drawer.rssHigh")}
                    onClick={() => postToHost({ kind: "action", action: "restart" })}
                  >
                    {t("drawer.restart")}
                  </button>
                </>
              ) : null}
            </span>
          </div>
        )}
        <Row label={t("drawer.binary")} value={process.executable ?? "—"} />
        <Row
          label={t("drawer.capabilities")}
          value={`models ${capabilities.models ? t("drawer.yes") : t("drawer.no")} · thinking ${
            capabilities.thinking ? t("drawer.yes") : t("drawer.no")
          } · commands ${capabilities.commands}`}
        />
      </div>

      <div className={styles.statusSection}>
        <Row
          label={t("drawer.commands")}
          value={commands.length === 0 ? "—" : commands.map((command) => `/${command.name}`).join("  ")}
          title={commands.map((command) => `/${command.name} — ${command.description}`).join("\n")}
        />
      </div>
    </div>
  );
}
