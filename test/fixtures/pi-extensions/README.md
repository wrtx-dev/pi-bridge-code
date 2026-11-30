# pi 扩展 fixture

| 文件 | 用途 |
| --- | --- |
| `ui-probe.ts` | 逐项触发 9 种 `extension_ui_request`，用来验收 docs/rpc-adapter.md §5.8 与 roadmap M1 的交互层 |

## 用法

1. 设置 `piBridge.extraArgs`：

   ```json
   ["-e", "/绝对路径/pi-bridge-code/test/fixtures/pi-extensions/ui-probe.ts"]
   ```

2. 点侧边栏头部 ⟳ 重启 pi（`extraArgs` 属于启动参数，改完必须重启进程）。
3. 在输入框发送 `/ui-probe all`，或单独跑某一项：

   | 子命令 | 验证内容 |
   | --- | --- |
   | `confirm` | 「是」→ 扩展收到 `true`；「否」→ `false`；Esc → `undefined` |
   | `select` | 3 个短选项走内联卡，选中回原文 |
   | `select-long` | 8 个长选项（M2 起应升格为抽屉） |
   | `input` | 提交文本 / 取消 |
   | `editor` | prefill 预填、多行编辑后全文回传 |
   | `notify` | info/warning/error 三种样式 + 同文 10s 去重 |
   | `status` | 两个 `statusKey` 并存、单独清除 |
   | `widget` | 输入框上下两个 widget、10s 后清除 |
   | `title` | 只记日志，不劫持窗口标题 |
   | `text` | `set_editor_text` 写入输入框（不覆盖已有草稿） |

每次结果会通过 `notify` 回显成 `[ui-probe] <方法> → <值>`，所以跑完能在流里看到每个方法的实际返回值。

该文件不参与构建，也不受仓库 tsconfig 约束（pi 用 jiti 直接加载 TS）。

## 自动化

`test/live-session.test.ts` 会自动加载本扩展并跑 `confirm` / `select` / `input` / `editor` / `notify` 五个子命令，断言扩展收到的返回值：

```bash
PI_BRIDGE_LIVE=1 npx vitest run test/live-session.test.ts
```
