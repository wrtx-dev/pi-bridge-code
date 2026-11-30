/**
 * 状态抽屉（status-surfaces.md §1 的「按需」层）：用户主动展开才显示。
 *
 * 只读取 `ChatState`，不发起任何 RPC；数字格式化统一走 shared/format。
 */
import type { ReactNode } from "react";
import { formatCost, formatPercent, formatTokens } from "../../shared/format";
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
  const tokenParts = stats
    ? `in ${formatTokens(stats.tokens.input)} · out ${formatTokens(stats.tokens.output)} · cache ${formatTokens(stats.tokens.cacheRead)}`
    : "—";

  return (
    <div className={styles.statusDrawer} aria-label="status details">
      <Row label="name" value={state.identity.name ?? t("header.session.untitled")} />
      <Row label="session" value={state.identity.sessionId ?? "—"} />
      <Row label="file" value={state.identity.sessionFile ?? "—"} />
      <Row label="messages" value={`${counts.messages} · pending ${counts.pending}`} />

      <div className={styles.statusSection}>
        <Row label="model" value={model ? `${model.provider}/${model.id}` : "—"} />
        <Row label="context" value={model ? `${formatTokens(model.contextWindow)} · max ${formatTokens(model.maxTokens)}` : "—"} />
        <Row label="reasoning" value={model ? (model.reasoning ? "yes" : "no") : "—"} />
        <Row
          label={t("header.thinking", { level: "thinking" })}
          value={`${thinking.current ?? "—"} · [${thinking.available.join(", ") || "—"}]`}
        />
      </div>

      <div className={styles.statusSection}>
        <Row label="tokens" value={tokenParts} />
        <Row label="total" value={formatTokens(stats?.tokens.total)} />
        <Row label="cost" value={formatCost(stats?.cost)} />
        <Row label="context" value={formatPercent(stats?.context?.percent ?? null)} />
        <Row label="tool calls" value={stats?.toolCalls === undefined ? "—" : String(stats.toolCalls)} />
      </div>

      <div className={styles.statusSection}>
        <Row label="pi pid" value={process.pid === null ? "—" : String(process.pid)} />
        <Row label="restarts" value={String(process.restarts)} />
        <Row label="binary" value={process.executable ?? "—"} />
        <Row
          label="capabilities"
          value={`models ${capabilities.models ? "yes" : "no"} · thinking ${capabilities.thinking ? "yes" : "no"} · commands ${capabilities.commands}`}
        />
      </div>

      <div className={styles.statusSection}>
        <Row
          label="commands"
          value={commands.length === 0 ? "—" : commands.map((command) => `/${command.name}`).join("  ")}
          title={commands.map((command) => `/${command.name} — ${command.description}`).join("\n")}
        />
      </div>
    </div>
  );
}
