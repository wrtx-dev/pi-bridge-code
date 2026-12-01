import type { Locale } from "./protocol";

/**
 * 单份文案表，宿主与 webview 共用（避免两套 key 漂移）。
 * 新增语言 = 给每条文案加一列 + 在 `piBridge.language` 枚举里加一项（docs/ui-and-state.md §6）。
 */
export const MESSAGES = {
  "app.connecting": { en: "Connecting to pi…", "zh-CN": "正在连接 pi…" },
  "status.thinking": { en: "thinking", "zh-CN": "推理等级" },
  "status.dialogs": { en: "pending dialogs: {count}", "zh-CN": "待处理交互：{count}" },
  "status.open": { en: "Click to open Pi Bridge", "zh-CN": "点击打开 Pi Bridge" },
  "state.ready": { en: "Ready", "zh-CN": "就绪" },
  "state.running": { en: "Running…", "zh-CN": "运行中…" },
  "state.waiting": { en: "Waiting for you", "zh-CN": "等待你操作" },
  "state.aborted": { en: "Aborted", "zh-CN": "已中止" },
  "state.crashed": { en: "pi exited", "zh-CN": "pi 已退出" },
  "state.missing": { en: "pi not found", "zh-CN": "未找到 pi" },
  "state.noWorkspace": { en: "open a folder", "zh-CN": "请先打开文件夹" },

  "header.session.untitled": { en: "Untitled session", "zh-CN": "未命名会话" },
  "header.model.none": { en: "No model", "zh-CN": "未选择模型" },
  "header.thinking": { en: "think · {level}", "zh-CN": "推理 · {level}" },
  "header.context": { en: "context {value}", "zh-CN": "上下文 {value}" },
  "header.action.newSession": { en: "New session", "zh-CN": "新建会话" },
  "header.action.restart": { en: "Restart pi", "zh-CN": "重启 pi" },
  "header.action.settings": { en: "Settings", "zh-CN": "设置" },
  "header.action.output": { en: "Show log", "zh-CN": "显示日志" },

  "transcript.empty.title": { en: "No messages yet", "zh-CN": "还没有消息" },
  "transcript.empty.body": {
    en: "Type below and press Enter. The transcript is the only scrolling surface.",
    "zh-CN": "在下面输入并回车。消息流是这里唯一的滚动区域。",
  },
  "transcript.jumpToBottom": { en: "New messages ↓", "zh-CN": "有新消息 ↓" },

  "composer.placeholder": { en: "Message pi…", "zh-CN": "给 pi 发消息…" },
  "composer.send": { en: "Send", "zh-CN": "发送" },
  "composer.stop": { en: "Stop", "zh-CN": "停止" },
  "composer.enabledHint": { en: "Enter to send · Shift+Enter for a new line", "zh-CN": "Enter 发送 · Shift+Enter 换行" },
  "composer.enabledHintMod": {
    en: "⌘/Ctrl+Enter to send · Enter for a new line",
    "zh-CN": "⌘/Ctrl+Enter 发送 · Enter 换行",
  },
  "notify.complete": { en: "pi finished — {name}", "zh-CN": "pi 已完成 · {name}" },
  "composer.runningHint": {
    en: "Running — Enter steers · ⌥/Alt+Enter queues a follow-up · Esc stops",
    "zh-CN": "运行中：Enter 插入引导 · ⌥/Alt+Enter 排队后续 · Esc 停止",
  },
  "composer.removePill": { en: "Remove context", "zh-CN": "移除上下文" },
  "composer.attach": { en: "Attach file", "zh-CN": "添加文件" },
  "composer.attachLabel": { en: "Reference", "zh-CN": "引用文件" },
  "empty.title": { en: "Start a new conversation", "zh-CN": "开始新对话" },
  "empty.subtitle": { en: "Continue a session from this folder, or start fresh", "zh-CN": "从当前目录的会话继续，或新建一个" },
  "empty.recent": { en: "Recent sessions in this folder", "zh-CN": "当前目录的最近会话" },
  "empty.noSessions": { en: "No sessions in this folder yet", "zh-CN": "这个目录还没有历史会话" },
  "empty.newSession": { en: "＋ New session", "zh-CN": "＋ 新建会话" },
  "empty.tip": { en: "or just type below — @ for files, / for commands", "zh-CN": "或直接在下方输入 —— @ 引用文件，/ 查看命令" },
  "time.justNow": { en: "just now", "zh-CN": "刚刚" },
  "time.minutesAgo": { en: "{count}m ago", "zh-CN": "{count} 分钟前" },
  "time.hoursAgo": { en: "{count}h ago", "zh-CN": "{count} 小时前" },
  "time.daysAgo": { en: "{count}d ago", "zh-CN": "{count} 天前" },
  "empty.open": { en: "Open", "zh-CN": "打开" },
  "composer.bashMode": { en: "bash · shell passthrough", "zh-CN": "bash · shell 直通" },
  "toast.dismiss": { en: "dismiss", "zh-CN": "关闭" },
  "completion.spacePath": {
    en: "path contains spaces; adjust it manually after inserting",
    "zh-CN": "含空格，插入后需手动处理",
  },
  "transcript.trimmed": {
    en: "Trimmed {count} oldest messages to keep the session window at 2000",
    "zh-CN": "已丢弃最早的 {count} 条消息，消息窗口保持 2000 条",
  },
  "session.alreadyRunning": {
    en: "This session is already running; switched to the existing process",
    "zh-CN": "该会话已在运行，已切换到现有进程",
  },
  "composer.bashEmpty": { en: "Type a command after !", "zh-CN": "在 ! 后面输入要执行的命令" },
  "composer.bashPillsIgnored": {
    en: "Shell passthrough ignores context pills",
    "zh-CN": "shell 直通不使用上下文 pill",
  },
  "composer.hostText.title": {
    en: "An extension wants to write into the composer",
    "zh-CN": "扩展要写入输入框",
  },
  "composer.hostText.overwrite": { en: "Overwrite", "zh-CN": "覆盖" },
  "composer.hostText.append": { en: "Append", "zh-CN": "追加" },
  "composer.fromExtension": { en: "from extension", "zh-CN": "来自扩展" },
  "message.images": { en: "🖼 {count} image(s)", "zh-CN": "🖼 {count} 张图片" },
  "queue.clear": { en: "Clear", "zh-CN": "清空" },
  "queue.steer": { en: "steer", "zh-CN": "插话" },
  "queue.followUp": { en: "follow-up", "zh-CN": "后续" },
  "queue.aria": { en: "queued messages", "zh-CN": "排队消息" },
  "composer.imageLimit": { en: "At most {count} images per message", "zh-CN": "一条消息最多 {count} 张图片" },
  "composer.imageTooLarge": { en: "Image over 5MB: {name}", "zh-CN": "图片超过 5MB：{name}" },
  "composer.selectionOnly": {
    en: "Select some code in the editor first",
    "zh-CN": "先在编辑器里选中一段代码",
  },
  "composer.limitsNoticed": { en: "Some context was dropped", "zh-CN": "部分上下文未发送" },
  "composer.disabled.missing": { en: "Install pi to start", "zh-CN": "安装 pi 后即可开始" },
  "composer.disabled.connecting": { en: "Connecting to pi…", "zh-CN": "正在连接 pi…" },
  "composer.disabled.crashed": { en: "pi is not running", "zh-CN": "pi 未运行" },

  "guide.missing.title": { en: "pi is not installed", "zh-CN": "未找到 pi" },
  "guide.missing.body": {
    en: "Pi Bridge drives the pi CLI over RPC. Install it, then detect again. Nothing is uploaded from this panel.",
    "zh-CN": "Pi Bridge 通过 RPC 驱动 pi 命令行。安装后点「重新检测」即可。这个面板不会上传任何内容。",
  },
  "guide.handshake.title": { en: "pi did not answer", "zh-CN": "pi 没有响应" },
  "guide.handshake.body": {
    en: "The process started but the RPC handshake failed. Check the log for the exact error, then retry.",
    "zh-CN": "进程启动了，但 RPC 握手失败。看日志里的具体错误，然后重试。",
  },
  "guide.noWorkspace.title": { en: "Open a folder first", "zh-CN": "请先打开一个文件夹" },
  "guide.noWorkspace.body": {
    en: "Pi Bridge runs pi with the workspace root as its working directory, so it needs a single local folder.",
    "zh-CN": "Pi Bridge 以工作区根目录作为 pi 的工作目录，因此需要先打开一个本地文件夹。",
  },
  "guide.install": { en: "Install command", "zh-CN": "安装命令" },
  "guide.detect": { en: "Detect again", "zh-CN": "重新检测" },
  "guide.settings": { en: "Open settings", "zh-CN": "打开设置" },
  "guide.output": { en: "Show log", "zh-CN": "显示日志" },
  "guide.copy": { en: "Copy", "zh-CN": "复制" },
  "guide.copied": { en: "Copied", "zh-CN": "已复制" },

  "dialog.resize": { en: "resize", "zh-CN": "调整高度" },
  "dialog.heading": { en: "Extension request", "zh-CN": "扩展请求" },
  "dialog.pending": { en: "{count} more pending", "zh-CN": "还有 {count} 个待处理" },
  "dialog.confirm.yes": { en: "Yes", "zh-CN": "是" },
  "dialog.confirm.no": { en: "No", "zh-CN": "否" },
  "dialog.select.cancel": { en: "Cancel", "zh-CN": "取消" },
  "dialog.input.submit": { en: "Submit", "zh-CN": "提交" },
  "dialog.input.emptyConfirm": { en: "Send empty text?", "zh-CN": "确认提交空文本？" },
  "dialog.editor.submit": { en: "Submit", "zh-CN": "提交" },
  "dialog.editor.open": { en: "Open in editor", "zh-CN": "在编辑器中打开" },
  "dialog.editor.hint": {
    en: "Multi-line editing happens in an editor panel. Closing the panel keeps the request in the queue.",
    "zh-CN": "多行编辑在编辑器面板中完成；关闭面板不会取消请求。",
  },
  "dialog.cancelled": { en: "Request cancelled", "zh-CN": "请求已取消" },
  "dialog.timedOut": { en: "Request timed out and was cancelled", "zh-CN": "请求已超时并自动取消" },
  "dialog.queueNotice": { en: "Extension request arrived", "zh-CN": "收到扩展请求" },

  "message.thinking": { en: "Thinking", "zh-CN": "思考" },
  "message.aborted": { en: "aborted", "zh-CN": "已中止" },
  "message.usage": { en: "{total} tok · {cost}", "zh-CN": "{total} tok · {cost}" },
  "message.copy": { en: "Copy", "zh-CN": "复制" },
  "message.copied": { en: "Copied", "zh-CN": "已复制" },

  "tool.pending": { en: "pending", "zh-CN": "等待" },
  "tool.running": { en: "running", "zh-CN": "运行中" },
  "tool.ok": { en: "done", "zh-CN": "完成" },
  "tool.error": { en: "failed", "zh-CN": "失败" },
  "tool.approval.applied": { en: "applied", "zh-CN": "已应用" },
  "tool.approval.rejected": { en: "rejected", "zh-CN": "已拒绝" },
  "tool.approval.auto": { en: "auto-applied", "zh-CN": "自动应用" },
  "trust.title": { en: "Workspace is not trusted", "zh-CN": "工作区未信任" },
  "trust.body": {
    en: "writes still ask for approval one by one; trust the workspace to reduce interruptions",
    "zh-CN": "写入仍会逐次请求批准；信任工作区可减少打断",
  },
  "trust.action": { en: "Trust workspace", "zh-CN": "信任并继续" },
  "tool.raw": { en: "Raw arguments", "zh-CN": "原始参数" },
  "tool.output": { en: "Output", "zh-CN": "输出" },
  "tool.truncated": { en: "Output truncated (first 200KB kept)", "zh-CN": "输出已截断（保留前 200KB）" },
  "tool.empty": { en: "No output", "zh-CN": "无输出" },

  "notice.shellBlocked": { en: "Shell command blocked: {reason}", "zh-CN": "shell 命令被拦截：{reason}" },
  "shell.confirmTitle": { en: "Run this shell command?", "zh-CN": "运行这条 shell 命令？" },
  "shell.run": { en: "Run", "zh-CN": "运行" },
  "shell.cancelled": { en: "Shell command cancelled", "zh-CN": "已取消 shell 命令" },
  "notice.guardMissing": {
    en: "guard is not built — writes are NOT intercepted (run npm run build)",
    "zh-CN": "guard 未构建，写入不受拦截（运行 npm run build）",
  },
  "notice.allowUnsafe": {
    en: "allowUnsafe is on: all write and shell guards are disabled",
    "zh-CN": "allowUnsafe 已开启：写入与 shell 的全部硬拦截已关闭",
  },
  "guard.block.outside": { en: "Target path is outside the workspace", "zh-CN": "目标路径不在工作区内" },
  "guard.block.protected": {
    en: "Blocked by protected path rule \"{rule}\"",
    "zh-CN": "命中受保护路径规则「{rule}」",
  },
  "guard.block.dangerous": {
    en: "Blocked by dangerous command rule \"{rule}\"",
    "zh-CN": "命中危险命令规则「{rule}」",
  },
  "guard.block.noProposal": { en: "Could not build an approval proposal", "zh-CN": "无法生成审批提案" },
  "guard.block.noShellProposal": { en: "Could not build a shell proposal", "zh-CN": "无法生成 shell 提案" },
  "guard.reject.write": { en: "User rejected the write to {target}", "zh-CN": "用户拒绝了写入 {target}" },
  "guard.reject.writeComment": {
    en: "User rejected the write to {target}: {comment}",
    "zh-CN": "用户拒绝了写入 {target}：{comment}",
  },
  "guard.reject.shell": { en: "User rejected the shell command", "zh-CN": "用户拒绝了 shell 命令" },
  "guard.reject.shellComment": {
    en: "User rejected the shell command: {comment}",
    "zh-CN": "用户拒绝了 shell 命令：{comment}",
  },
  "guard.cancel.write": { en: "User cancelled the write", "zh-CN": "用户取消了写入" },
  "guard.cancel.shell": { en: "User cancelled the shell command", "zh-CN": "用户取消了 shell 命令" },
  "guard.timeout": { en: "User did not respond", "zh-CN": "用户未响应" },
  "guard.error": { en: "pi-bridge-guard: {error}", "zh-CN": "pi-bridge-guard: {error}" },
  "revert.button": { en: "Revert {count}", "zh-CN": "撤销 {count}" },
  "revert.notGit": {
    en: "This workspace is not a git repository, so changes cannot be reverted",
    "zh-CN": "当前工作区不是 git 仓库，无法撤销",
  },
  "revert.done": { en: "Reverted {count} file(s)", "zh-CN": "已撤销 {count} 个文件" },
  "revert.failed": { en: "Revert failed: {error}", "zh-CN": "撤销失败：{error}" },
  "approval.title": { en: "Write approval", "zh-CN": "写入审批" },
  "approval.files": { en: "{count} file(s)", "zh-CN": "{count} 个文件" },
  "approval.command": { en: "Command", "zh-CN": "命令" },
  "approval.apply": { en: "Apply", "zh-CN": "应用" },
  "approval.reject": { en: "Reject", "zh-CN": "驳回" },
  "approval.applyAll": { en: "Apply all", "zh-CN": "全部应用" },
  "approval.truncated": { en: "Too large to diff", "zh-CN": "文件过大，未计算 diff" },
  "approval.tooLarge": { en: "File too large for a line diff", "zh-CN": "文件过大，未计算行级 diff" },
  "approval.noChanges": { en: "No line changes", "zh-CN": "没有行级变化" },
  "approval.commentPlaceholder": {
    en: "Optional reason for rejecting — sent back to pi",
    "zh-CN": "驳回理由（可选），会作为 tool result 回给 pi",
  },
  "approval.reviewDiff": { en: "Review diff", "zh-CN": "审阅 diff" },
  "notice.singleModel": { en: "Only one model available", "zh-CN": "只有一个可用模型" },
  "notice.noThinking": { en: "This model does not support reasoning levels", "zh-CN": "当前模型不支持推理等级" },
  "notice.compacted": { en: "Context compacted", "zh-CN": "上下文已压缩" },
  "notice.compactedTokens": {
    en: "Context compacted: {before} → {after}",
    "zh-CN": "上下文已压缩：{before} → {after}",
  },
  "notice.selectionTooLong": {
    en: "Selection {label} is over {limit} lines and was truncated",
    "zh-CN": "选区 {label} 超过 {limit} 行，已截断",
  },
  "notice.imageTooMany": {
    en: "At most {count} images per message; extra images were ignored",
    "zh-CN": "一条消息最多 {count} 张图片，多出的图片已忽略",
  },
  "notice.imageTooLarge": {
    en: "Image {name} is over {mb}MB and was ignored",
    "zh-CN": "图片 {name} 超过 {mb}MB，已忽略",
  },

  "settings.restartNotice": {
    en: "Settings updated — restart pi to apply",
    "zh-CN": "设置已更新，重启 pi 后生效",
  },

  "settings.group.approval": { en: "Approval & safety (C)", "zh-CN": "审批与安全 (C)" },
  "settings.group.interaction": { en: "Interaction & context (C)", "zh-CN": "交互与上下文 (C)" },
  "settings.group.launch": { en: "Launch options (L2 · restart pi)", "zh-CN": "启动参数 (L2 · 需重启 pi)" },
  "settings.group.modes": {
    en: "Queue & automation (L1 · live)",
    "zh-CN": "队列与自动化 (L1 · 即时生效)",
  },
  "settings.mode.one": { en: "one-at-a-time", "zh-CN": "one-at-a-time（逐个交付）" },
  "settings.mode.all": { en: "all", "zh-CN": "all（一次全部）" },
  "settings.group.runtime": { en: "Runtime (L1 · composer action row)", "zh-CN": "运行时 (L1 · 在输入区切换)" },
  "settings.group.l3": { en: "pi settings.json (L3 · read-only)", "zh-CN": "pi settings.json (L3 · 只读)" },
  "settings.editApproval.preview": { en: "preview (review before write)", "zh-CN": "preview（先审后写）" },
  "settings.editApproval.perTool": { en: "perTool (confirm each time)", "zh-CN": "perTool（逐次确认）" },
  "settings.editApproval.auto": { en: "auto (write directly)", "zh-CN": "auto（直接写）" },
  "settings.bashApproval.deny": { en: "deny-dangerous (block dangerous)", "zh-CN": "deny-dangerous（危险命令硬拦）" },
  "settings.bashApproval.confirm": { en: "confirm (confirm all)", "zh-CN": "confirm（全部确认）" },
  "settings.bashApproval.auto": { en: "auto (allow all)", "zh-CN": "auto（全放行）" },
  "settings.streaming.steer": { en: "steer (insert guidance)", "zh-CN": "steer（插入引导）" },
  "settings.streaming.followUp": { en: "followUp (queue after turn)", "zh-CN": "followUp（排队后续）" },
  "settings.followPi": { en: "follow pi", "zh-CN": "跟随 pi" },
  "settings.l1Hint": {
    en: "Model and thinking are switched from the composer action row; queue modes come from pi settings.",
    "zh-CN": "模型与 thinking 在输入区动作行切换；队列模式由 pi 设置决定。",
  },
  "settings.l3Hint": {
    en: "compaction / retry / packages are read by pi itself; this panel only links to the file.",
    "zh-CN": "compaction / retry / packages 等高级项由 pi 读取，面板只提供跳转。",
  },
  "drawer.aria": { en: "status details", "zh-CN": "状态详情" },
  "drawer.name": { en: "name", "zh-CN": "会话名" },
  "drawer.session": { en: "session", "zh-CN": "会话 ID" },
  "drawer.file": { en: "file", "zh-CN": "会话文件" },
  "drawer.messages": { en: "messages", "zh-CN": "消息" },
  "drawer.model": { en: "model", "zh-CN": "模型" },
  "drawer.context": { en: "context", "zh-CN": "上下文" },
  "drawer.reasoning": { en: "reasoning", "zh-CN": "推理" },
  "drawer.thinking": { en: "thinking", "zh-CN": "推理等级" },
  "drawer.tokens": { en: "tokens", "zh-CN": "token" },
  "drawer.total": { en: "total", "zh-CN": "总计" },
  "drawer.cost": { en: "cost", "zh-CN": "费用" },
  "drawer.usage": { en: "context usage", "zh-CN": "上下文占用" },
  "drawer.toolCalls": { en: "tool calls", "zh-CN": "工具调用" },
  "drawer.pid": { en: "pi pid", "zh-CN": "pi 进程" },
  "drawer.restarts": { en: "restarts", "zh-CN": "重启次数" },
  "drawer.rss": { en: "memory (RSS)", "zh-CN": "内存 (RSS)" },
  "drawer.restart": { en: "restart session", "zh-CN": "重启会话" },
  "drawer.rssHigh": {
    en: "over 1.5GB, restating the session is recommended",
    "zh-CN": "超过 1.5GB，建议重启会话",
  },
  "drawer.binary": { en: "binary", "zh-CN": "可执行文件" },
  "drawer.capabilities": { en: "capabilities", "zh-CN": "能力" },
  "drawer.commands": { en: "commands", "zh-CN": "命令" },
  "drawer.yes": { en: "yes", "zh-CN": "有" },
  "drawer.no": { en: "no", "zh-CN": "无" },
  "settings.title": { en: "Pi Bridge settings", "zh-CN": "Pi Bridge 设置" },
  "settings.save": { en: "Save", "zh-CN": "保存" },
  "settings.openPi": { en: "Open pi settings.json", "zh-CN": "打开 pi settings.json" },
  "settings.openVscode": { en: "Open VS Code settings", "zh-CN": "打开 VS Code 设置" },
  "settings.saved": { en: "Saved {key}", "zh-CN": "已保存 {key}" },
  "settings.restart": { en: "{key} saved — restart pi to apply", "zh-CN": "{key} 已保存，重启 pi 后生效" },
  "settings.note": {
    en: "C settings apply immediately. L2 settings take effect after restarting pi. L1 (model/thinking) is controlled from the composer action row.",
    "zh-CN": "C 层立即生效；L2 需重启 pi；L1（模型/thinking）在输入区动作行控制。",
  },
  "history.title": { en: "Session history", "zh-CN": "会话历史" },
  "history.messages": { en: "{count} message(s)", "zh-CN": "{count} 条消息" },
  "history.rename": { en: "Session name", "zh-CN": "会话名" },
  "history.forkFrom": { en: "Fork from a user message", "zh-CN": "从某条消息分叉" },
  "history.fork": { en: "Fork", "zh-CN": "分叉" },
  "history.tree": { en: "Fork tree", "zh-CN": "分叉树" },
  "history.treeEmpty": { en: "No forkable messages yet", "zh-CN": "还没有可 fork 的消息" },
  "history.treeTruncated": { en: "Tree truncated", "zh-CN": "树过大，已截断" },
  "history.sessions": { en: "Recent sessions", "zh-CN": "最近会话" },
  "history.noSessions": { en: "No local sessions found", "zh-CN": "没有找到本地会话" },
  "history.current": { en: "current", "zh-CN": "当前" },
  "history.open": { en: "Open", "zh-CN": "打开" },
  "history.switched": { en: "Switched session", "zh-CN": "已切换会话" },
  "history.noForks": { en: "No user messages yet", "zh-CN": "还没有可 fork 的用户消息" },
  "history.actions": { en: "Session actions", "zh-CN": "会话操作" },
  "history.clone": { en: "Clone branch", "zh-CN": "克隆当前分支" },
  "history.export": { en: "Export HTML", "zh-CN": "导出 HTML" },
  "history.compact": { en: "Compact context", "zh-CN": "压缩上下文" },
  "history.compactPlaceholder": {
    en: "Optional focus instructions",
    "zh-CN": "可选的压缩说明（例如：保留测试改动）",
  },
  "history.note": {
    en: "Fork and clone switch the pi process to a new session; the sidebar replays the new transcript.",
    "zh-CN": "分叉与克隆会让 pi 在进程内切到新会话，侧边栏会重放新会话的消息。",
  },
  "history.opened": { en: "Session history opened", "zh-CN": "已打开会话历史" },
  "history.forked": { en: "Forked into a new session", "zh-CN": "已分叉到新会话" },
  "history.exported": { en: "Exported: {path}", "zh-CN": "已导出：{path}" },
  "retry.title": { en: "Retrying {attempt}/{max}", "zh-CN": "重试中 {attempt}/{max}" },
  "retry.in": { en: "next attempt in {seconds}s", "zh-CN": "{seconds}s 后重试" },
  "retry.stop": { en: "Stop retrying", "zh-CN": "停止重试" },
  "status.showDetails": { en: "details", "zh-CN": "详情" },
  "status.hideDetails": { en: "hide", "zh-CN": "收起" },
  "status.context": { en: "context {value}", "zh-CN": "上下文 {value}" },
  "status.cost": { en: "{value}", "zh-CN": "{value}" },
  "status.tokens": { en: "{value} tok", "zh-CN": "{value} tok" },

  "error.banner": { en: "Pi Bridge error", "zh-CN": "Pi Bridge 错误" },
  "link.blocked": { en: "Only http(s) links can be opened", "zh-CN": "只允许打开 http(s) 链接" },
  "error.restart": { en: "Restart pi", "zh-CN": "重启 pi" },
  "error.output": { en: "Show log", "zh-CN": "显示日志" },
} as const;

export type MessageKey = keyof typeof MESSAGES;

/** 按 locale 取文案并替换 `{name}` 占位符；缺 key 时返回 key 本身，便于发现漏登记。 */
export function t(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const entry: Record<Locale, string> | undefined = MESSAGES[key];
  if (!entry) return key;
  const template = entry[locale];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * 解析界面语言：`auto` 跟随 VS Code 的显示语言，否则用显式设置。
 * 只识别中文语言标签（`zh-cn` / `zh-hans`…），其他一律回退英文。
 */
export function resolveLocale(vscodeLanguage: string, setting: "auto" | Locale): Locale {
  if (setting !== "auto") return setting;
  return vscodeLanguage.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}
