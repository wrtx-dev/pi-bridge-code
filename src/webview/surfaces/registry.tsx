/**
 * 界面面注册表（docs/architecture.md §11.4）。
 *
 * 侧边栏按固定槽位顺序渲染；新增一块界面 = 注册一个 surface，
 * 不改 App 的渲染逻辑。槽位顺序就是位置契约（原型 chat-main / extension-ui）。
 */
import type { ComponentType } from "react";
import { AutoApproveBar } from "./AutoApproveBar";
import { Banner } from "./Banner";
import { Composer } from "./Composer";
import { DialogLayer } from "./DialogLayer";
import { GoalBar } from "./GoalBar";
import { QueueBar } from "./QueueBar";
import { RetryBar } from "./RetryBar";
import { StatusDrawer } from "./StatusDrawer";
import { StatusLine } from "./StatusLine";
import { Toasts } from "./Toasts";
import { Transcript } from "./Transcript";
import { WidgetLayer } from "./WidgetLayer";

export type SurfaceSlot =
  | "header"
  | "banner"
  | "goal"
  | "transcript"
  | "inline"
  | "retry"
  | "widgetAbove"
  | "queue"
  | "drawer"
  | "autoApprove"
  | "composer"
  | "widgetBelow"
  | "statusline"
  | "toasts";

export interface SurfaceDefinition {
  slot: SurfaceSlot;
  component: ComponentType;
}

/** 渲染顺序即数组顺序；`drawer` 目前承载按需展开的状态抽屉。 */
export const SIDEBAR_SURFACES: readonly SurfaceDefinition[] = [
  { slot: "banner", component: Banner },
  { slot: "goal", component: GoalBar },
  { slot: "transcript", component: Transcript },
  { slot: "inline", component: DialogLayer },
  { slot: "retry", component: RetryBar },
  { slot: "widgetAbove", component: () => <WidgetLayer placement="aboveEditor" /> },
  { slot: "queue", component: QueueBar },
  { slot: "drawer", component: StatusDrawer },
  { slot: "autoApprove", component: AutoApproveBar },
  { slot: "composer", component: Composer },
  { slot: "widgetBelow", component: () => <WidgetLayer placement="belowEditor" /> },
  { slot: "statusline", component: StatusLine },
  { slot: "toasts", component: Toasts },
];
