# 原型图索引

本目录是 **Pi Bridge 的位置契约**（决策 D15）。`docs/ui-and-state.md` 描述行为，这里描述**哪个元素在哪个区域、谁在谁左边、占多宽、什么层级**。

> **实现时不做像素级复刻。** 对齐的是位置与结构约束，不是字体粗细、1–2px 间距或图标细节。视觉细节一律按 VS Code 主题变量落地。
> 但**结构/层级不一致必须改代码或先改原型**——不允许"实现时顺手换个布局"。详见 `docs/ui-and-state.md §8`。

> ⚠️ 不要手改 SVG。所有 SVG 由 `generate.py` 生成；要改视觉，改脚本后重新生成。

```bash
python3 docs/prototypes/generate.py     # 重新生成 14 个 SVG
```

生成器用同一份布局代码输出明暗两套配色，保证两套永远同步。标注编号画在画布左右留白处并用引线指入画面，因此不会遮挡界面内容。共 7 个界面 × 2 套 = 14 个 SVG。

## 1. 文件清单

| 界面 | 深色 | 浅色 | 宿主 | 画布 |
| --- | --- | --- | --- | --- |
| 主聊天面板 | `chat-main.dark.svg` | `chat-main.light.svg` | 侧边栏 WebviewView | 400 × 856 |
| 新会话空态 | `chat-empty.dark.svg` | `chat-empty.light.svg` | 侧边栏 WebviewView | 400 × 856 |
| 扩展交互层 | `extension-ui.dark.svg` | `extension-ui.light.svg` | 侧边栏 WebviewView | 440 × 820 |
| Diff 审批视图 | `diff-review.dark.svg` | `diff-review.light.svg` | 编辑器区 WebviewPanel | 1040 × 700 |
| 历史与会话树 | `history-fork.dark.svg` | `history-fork.light.svg` | 编辑器区 WebviewPanel | 900 × 620 |
| 设置面板 | `settings.dark.svg` | `settings.light.svg` | 编辑器区 WebviewPanel | 620 × 980 |
| 系统提示词面板 | `system-prompt.dark.svg` | `system-prompt.light.svg` | 编辑器区 WebviewPanel | 760 × 720 |

配色基准：深色取 VS Code Default Dark Modern，浅色取 Default Light Modern。实现里必须用 `--vscode-*` 变量，不得硬编码这里的色值（详见 `AGENTS.md §2` R3）。

## 2. 主聊天面板（`chat-main.*.svg`）

| # | 标注 |
| --- | --- |
| ① | VS Code 视图标题栏（chrome）：容器标题 `Pi Bridge`（与辅助栏 tab 共用）+ 历史/新建/重启/系统提示词/设置图标；会话名在状态抽屉 |
| ② | 工具卡片：`read` 显示折叠摘要，`bash` 带输出与耗时，全部来自 `tool_execution_*` 事件 |
| ③ | 写入审批卡：真实基线 diff 预览 + Apply / Reject，由 guard 阻塞式 `tool_call` 驱动 |
| ④ | `@` / `/` 补全弹层：只插入路径，文件内容交给 pi 展开 |
| ⑤ | 队列条：steer / follow-up 分组显示，可单条清空 |
| ⑥ | 状态行：上下文占用、费用与 token，来自 `get_session_stats` |
| ⑦ | 上下文 pill：文件引用、编辑器选区、剪贴板截图 |
| ⑧ | 输入区：左上角 + 添加文件；左下角模型/thinking、右下角停止/发送（D20/D21） |

补充说明：

- 消息流是**唯一**的滚动容器；工具卡片与 diff 都在流内，不额外开 tab（决策 D2）。
- 思考块默认折叠成一行，点击展开；`piBridge.showThinking=false` 时完全不渲染。
- 审批卡的三段式（路径统计 → 迷你 diff → 动作）在 400px 宽下必须保持单行不换行。

## 2.1 新会话空态（`chat-empty.*.svg`）

| # | 标注 |
| --- | --- |
| ① | 头部：未命名会话、上下文 `—`、新会话/重启/设置入口 |
| ② | 最近会话：按当前工作目录过滤，显示名称/模型/时间，点击直接切会话 |
| ③ | 「＋ 新建会话」与直接输入的提示 |
| ④ | 输入区：单容器内的 📎 附件按钮、@、/、模型/thinking、发送（D21） |

## 3. 扩展交互层（`extension-ui.*.svg`）

对应决策 D13：**不是所有扩展交互都做成弹窗**。协议细节见 `docs/rpc-adapter.md §5`，形态选择规则见 §5.2。

| # | 标注 |
| --- | --- |
| ① | 头部状态 chips：运行态、上下文占用、费用、待批准与待处理计数（模型 / thinking 在输入区动作行，D20） |
| ② | 内联卡：`confirm` / `input` / 短 `select`，插在消息流末尾，不遮挡历史、不抢焦点 |
| ③ | 抽屉：长列表 `select`，可拖拽高度（默认 45%），底部固定取消与确认 |
| ④ | 待处理计数：同一 FIFO 队列里其余的请求数，卡片与抽屉都要显示 |
| ⑤ | toast：`notify` 的浮层，`warning` / `error` 不自动消失，同文 10 秒内去重 |
| ⑥ | widget 行：`setWidget` 的纯文本区，多个 key 纵向叠加，可带进度条 |
| ⑦ | 编辑器面板：`editor` / diff / 设置 / 历史都进编辑器区，不挤占侧边栏 |
| ⑧ | 抽屉打开时输入区置灰但保留内容，避免切走上下文 |

补充说明：

- 形态由**客户端**决定，不由扩展决定（扩展只知道自己是 `select`）。
- 内联卡与抽屉都用 `role="dialog"` + `aria-modal="false"`：不阻塞页面其余部分，用户仍可滚动消息流。
- 抽屉**不使用全屏遮罩**，只用顶部强调线与阴影表示层级——遮罩会让用户失去对消息流的参照。
- 同一队列里形态可以混用：内联卡确认完后，下一个长列表请求升格为抽屉。

---

## 4. Diff 审批视图（`diff-review.*.svg`）

| # | 标注 |
| --- | --- |
| ① | 变更总览与批量动作：全部应用 / 全部驳回 / 在编辑器打开 |
| ② | 文件栏：路径、增删行数、状态徽标；选中项带左侧强调条 |
| ③ | 并排 diff：基线来自 guard 在工具执行前读取的真实文件内容 |
| ④ | 行内讨论：回复会作为 block 的 `reason` 传回模型 |
| ⑤ | 单文件审批与快捷键；未响应时 guard 本地超时后阻塞并提示 |
| ⑥ | 标签页对应待审文件，也可切到已应用文件只读查看 |
| ⑦ | git 撤销入口：仅 git 仓库可用，非 git 时禁用并说明原因 |
| ⑧ | 已应用项保留在列表，便于本轮结束时统一回滚 |

补充说明：

- 默认并排（split），窗口窄于 720px 时自动降级为统一（unified）。
- 「驳回并说明」= 把行内评论拼成 `reason` 回传，模型会看到具体原因（对应 `rpc-adapter.md §4.3`）。
- 非 git 仓库时 ⑦ 整块变成灰字说明，不出按钮。

## 5. 历史与会话树（`history-fork.*.svg`）

| # | 标注 |
| --- | --- |
| ① | 搜索与新建：会话列表来自 pi 的 session 目录 |
| ② | 会话列表：名称、模型、时间、条数与 token，活跃 / 后台徽标 |
| ③ | 分支树：来自 `get_tree`，当前叶高亮并显示 entry 短 id |
| ④ | 放弃的分支以虚线暗色呈现，可从此处再次分叉 |
| ⑤ | 维护动作：`export_html` 导出、清理旧会话 |
| ⑥ | 统计与上下文占用条，数据来自 `get_session_stats` |
| ⑦ | 进程上限与 LRU 回收策略的可视说明（设置面板可调） |

补充说明：

- 切换会话 = 重建 pi 进程 + `--session`（决策 D1），右下角固定提示这句话，避免用户以为会话是热切换。
- 「从此处分叉」只在有过子分支的节点上出现，避免误操作。

## 6. 设置面板（`settings.*.svg`）

| # | 标注 |
| --- | --- |
| ① | 搜索与「打开 settings.json」：L3 项的最终归属地 |
| ② | L1 标记：切换即刻生效，走 RPC 命令（模型 / thinking / 队列模式 / 压缩 / 重试） |
| ③ | L2 标记：作为启动参数传给 pi，改动后提示重启，绝不静默重启 |
| ④ | C 标记：客户端即时生效，与 pi 无关（快捷键、审批策略、保护路径） |
| ⑤ | 危险开关：`allowUnsafe` 默认关闭；打开需二次确认，且红线常驻 |
| ⑥ | L3 只读项：只展示当前值并提供跳转，不接管写入 |
| ⑦ | 底部口径：L1 实时 / C 客户端 / L2 需重启 / L3 只读，四类分开交代 |

四种标记（**L1 / C / L2 / L3**）的完整映射表见 `docs/settings-mapping.md`。**标记是本设计最关键的信息层级**：不要为了“看起来统一”而把 L2 项做成假开关，也不要让 C 项伪装成会影响模型行为的设置。

## 6.1 系统提示词面板（`system-prompt.*.svg`）

| # | 标注 |
| --- | --- |
| ① | 标题动作：复制全文 / 复制 JSON（replay 结果）/ 刷新——全在宿主侧执行，不引入新协议 |
| ② | 元信息：会话名、模型、消息数，并标明“只读 · 当前会话上下文”（replay 自 `get_messages`） |
| ③ | 分段导航：按 replay 后的插入序（content 在前，然后 preamble / tools / rules / docs / project_context / skills / cwd …） |
| ④ | 正文只读等宽：按 pi 的语义 replay 所有 system 消息；超长段仅在展示上折叠并标注，复制仍是全文 |
| ⑤ | 底部口径：只读、不写回、不注入对话 |

补充说明：

- 入口在视图标题栏第四个动作（`navigation@4`；标题栏共五个：历史、新建、重启、系统提示词、设置）；不占快捷键，命令面板始终可用。
- 只展示**当前会话**的提示词；系统提示词是若干 system 消息的 replay 结果（`content` 追加、`sections` 按名补丁），所以面板要标出“由 N 条 system 消息 replay 得到”。

## 7. 设计规范摘要

| 项 | 值 |
| --- | --- |
| 基准字号 | 正文 12，说明 10.5，辅助 9.5，代码 10（统一在 setter 里维护） |
| 圆角 | 卡片 6–8，输入框 7，chip 半高，按钮 6 |
| 间距栅格 | 4 的倍数；卡片内边距 12；区块间距 16–24 |
| 侧边栏宽度 | 默认 400，最小 320（窄于此进入紧凑模式：隐藏状态行与 pill 图标） |
| 图标 | 单色线性，14–16px；不使用彩色 emoji（除用户自己插入的内容） |
| 品牌字标 | 头部写 `Pi Bridge`（11.5px / 700 / 字距 0.4），与 `displayName` 完全一致；禁止大写 `PI BRIDGE` 或 `PiBridge`（见 `AGENTS.md §1.1`） |
| 强调色 | 仅用于：主按钮、当前选中项、进行中状态、标注编号 |
| diff 语义色 | 增 = 绿系，删 = 红系；不用纯红/纯绿，需满足 AA 对比度 |
| 空态 | 每个 panel 必须有空态文案 + 一个主要动作，禁止空白页 |
| 交互层 | 内联卡 ≤ 220px 高；抽屉默认 45%、最高 80%；同一时刻只有一个交互等待用户 |
| 状态数字 | `tabular-nums`；token 用 k/M 缩写，费用两位小数，空值统一 `—`（见 `status-surfaces.md §4`） |

## 8. 新增或修改界面时的流程

1. 改 `generate.py` 中对应 `screen_*` 函数（只加新函数不必动 `compose`）。
2. 在 `main()` 的 `screens` 里注册 `(函数, 文件名前缀)`。
3. 重新生成，肉眼比对明暗两套。
4. 更新本文件的表格与图例；若涉及交互行为，同时更新 `docs/ui-and-state.md`；若出现新的状态展示，同步 `docs/status-surfaces.md`。
5. 先提交原型（`docs(prototypes): 中文说明`），再按原型实现 UI；实现完成后在 PR 里贴实现截图对照。

## 9. 相关文档

- 交互行为、状态模型、可访问性：`docs/ui-and-state.md`
- 架构与进程模型：`docs/architecture.md`
- 协议适配与审批机制：`docs/rpc-adapter.md`
- 设置三层映射：`docs/settings-mapping.md`
- 状态信息落位：`docs/status-surfaces.md`
- 工程规范（注释/测试/构建）：`docs/engineering.md`
- 里程碑与验收标准：`docs/roadmap.md`
