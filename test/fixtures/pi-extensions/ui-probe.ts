/**
 * Pi Bridge 的扩展交互自检（开发用，不随扩展发布）。
 *
 * 目的：不写任何测试代码，就能在真实 pi 里逐项触发 9 种 `extension_ui_request`，
 * 对应 docs/rpc-adapter.md §5.8 的验收清单与 docs/roadmap.md M1 的 confirm/notify 验收。
 *
 * 加载方式（任选其一）：
 *  1. 在 VS Code 设置里把 `piBridge.extraArgs` 设为
 *     ["-e", "<仓库绝对路径>/test/fixtures/pi-extensions/ui-probe.ts"]，然后点头部 ⟳ 重启 pi；
 *  2. 手动起进程：pi --mode rpc -e ./test/fixtures/pi-extensions/ui-probe.ts
 *
 * 用法：在聊天框输入 `/ui-probe all`（或 confirm / select / select-long / input / editor /
 * notify / status / widget / title / text）。每次交互结果会通过 notify 回显，
 * 所以同时也在验证 VS Code 通知的 10s 同文去重（D33；流内系统提示由 addNotice/flash 单独覆盖）。
 *
 * 这个文件不参与构建，也不受仓库 tsconfig 约束（pi 用 jiti 直接加载 TS）。
 */

export default function uiProbe(pi) {
  /** 把扩展实际收到的值回显出来；`undefined` 表示客户端回了 cancelled。 */
  const echo = (ctx, label, value) => {
    const text = value === undefined ? "undefined（已取消）" : JSON.stringify(value);
    ctx.ui.notify(`[ui-probe] ${label} → ${text}`, "info");
  };

  const runCase = async (which, ctx) => {
    switch (which) {
      case "confirm": {
        const ok = await ctx.ui.confirm("Pi Bridge 自检：confirm", "点「是」应返回 true，点「否」应返回 false，Esc 应返回 undefined。");
        echo(ctx, "confirm", ok);
        return;
      }
      case "select": {
        const choice = await ctx.ui.select("Pi Bridge 自检：短列表 select", ["开发", "预发", "生产"]);
        echo(ctx, "select", choice);
        return;
      }
      case "select-long": {
        // 8 个长选项：M2 起应自动升格为抽屉（docs/rpc-adapter.md §5.2）。
        const choice = await ctx.ui.select("Pi Bridge 自检：长列表 select", [
          "选项一：这是一个明显超过 24 个字符的长选项，用来触发抽屉形态",
          "选项二：同样很长，用来确认滚动条与底部固定动作",
          "选项三：选中后应把原文原样回传，不做任何改写",
          "选项四：如果你看到的是内联卡而不是抽屉，说明形态判断没生效",
          "选项五：Esc 应回 cancelled，而不是空字符串",
          "选项六：列表很长时不应该遮住整条消息流",
          "选项七：键盘 ↑↓ 应该能移动选中项",
          "选项八：最后一个选项，用来确认不会溢出容器",
        ]);
        echo(ctx, "select-long", choice);
        return;
      }
      case "input": {
        const value = await ctx.ui.input("Pi Bridge 自检：input", "随便输点什么");
        echo(ctx, "input", value);
        return;
      }
      case "editor": {
        const value = await ctx.ui.editor("Pi Bridge 自检：editor", "第一行（prefill）\n第二行\n第三行");
        echo(ctx, "editor", value);
        return;
      }
      case "notify": {
        ctx.ui.notify("[ui-probe] info 通知", "info");
        ctx.ui.notify("[ui-probe] warning 通知", "warning");
        ctx.ui.notify("[ui-probe] error 通知", "error");
        ctx.ui.notify("[ui-probe] info 通知", "info"); // 同文 10s 内应被去重
        return;
      }
      case "status": {
        ctx.ui.setStatus("ui-probe-a", "probe: A");
        ctx.ui.setStatus("ui-probe-b", "probe: B");
        ctx.ui.notify("[ui-probe] 两个 statusKey 已设置，10 秒后清除 A", "info");
        setTimeout(() => ctx.ui.setStatus("ui-probe-a", undefined), 10_000);
        return;
      }
      case "widget": {
        ctx.ui.setWidget("ui-probe-above", ["[ui-probe] 输入框上方的 widget", "第二行"]);
        ctx.ui.setWidget("ui-probe-below", ["[ui-probe] 输入框下方的 widget"], { placement: "belowEditor" });
        ctx.ui.notify("[ui-probe] widget 已设置，10 秒后清除", "info");
        setTimeout(() => {
          ctx.ui.setWidget("ui-probe-above", undefined);
          ctx.ui.setWidget("ui-probe-below", undefined);
        }, 10_000);
        return;
      }
      case "title": {
        ctx.ui.setTitle("pi — ui-probe");
        ctx.ui.notify("[ui-probe] setTitle 已发送（客户端只记日志，不劫持窗口标题）", "info");
        return;
      }
      case "text": {
        ctx.ui.setEditorText("来自 ui-probe 的文本：这段文字应该出现在输入框里");
        ctx.ui.notify("[ui-probe] set_editor_text 已发送", "info");
        return;
      }
      case "all": {
        const ok = await ctx.ui.confirm("Pi Bridge 自检：confirm", "先跑 confirm，点「是」继续。");
        echo(ctx, "confirm", ok);
        const choice = await ctx.ui.select("Pi Bridge 自检：短列表 select", ["开发", "预发", "生产"]);
        echo(ctx, "select", choice);
        const value = await ctx.ui.input("Pi Bridge 自检：input", "随便输点什么");
        echo(ctx, "input", value);
        const text = await ctx.ui.editor("Pi Bridge 自检：editor", "预填内容\n第二行");
        echo(ctx, "editor", text);
        ctx.ui.notify("[ui-probe] all 跑完：confirm / select / input / editor 各一次", "info");
        return;
      }
      default: {
        ctx.ui.notify(`[ui-probe] 未知子命令：${which}`, "error");
      }
    }
  };

  pi.registerCommand("ui-probe", {
    description: "Pi Bridge 扩展交互自检（confirm/select/input/editor/notify/setStatus/setWidget/setTitle/set_editor_text）",
    handler: async (args, ctx) => {
      await runCase(String(args || "all").trim(), ctx);
    },
  });
}
