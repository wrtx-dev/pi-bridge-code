/**
 * `setWidget` 的纯文本行区：多个 key 纵向叠加，aboveEditor / belowEditor 分开渲染。
 * RPC 下只允许字符串数组，不渲染组件（rpc-adapter.md §5.7）。
 */
import type { ReactNode } from "react";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function WidgetLayer({ placement }: { placement: "aboveEditor" | "belowEditor" }): ReactNode {
  // selector 必须返回稳定引用：filter 放在渲染体里，否则 zustand v5 会因每次新数组而无限重渲染。
  const all = useAppStore((store) => store.state.widgets);
  const widgets = all.filter((widget) => widget.placement === placement);
  if (widgets.length === 0) return null;

  return (
    <>
      {widgets.map((widget) => (
        <div className={styles.widget} key={widget.key} data-widget-key={widget.key}>
          {widget.lines.join("\n")}
        </div>
      ))}
    </>
  );
}
