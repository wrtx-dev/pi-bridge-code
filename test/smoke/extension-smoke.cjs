/**
 * 在真实 VS Code 里跑的冒烟测试（由 scripts/smoke-vscode.mjs 启动）。
 *
 * 目的不是覆盖业务逻辑，而是回答一个单元测试回答不了的问题：
 * 清单里的视图容器、命令到底有没有被编辑器注册。
 */
const vscode = require("vscode");
const fs = require("fs");

exports.run = async () => {
  const problems = [];
  const notes = [];
  let activationMs = null;

  const extension = vscode.extensions.getExtension("khChen.pi-bridge");
  if (!extension) {
    problems.push("扩展未注册：khChen.pi-bridge");
  } else {
    const containers = extension.packageJSON.contributes?.viewsContainers?.activitybar ?? [];
    if (!containers.some((container) => container.id === "piBridge")) {
      problems.push("清单缺少活动栏容器 piBridge");
    }
    const started = Date.now();
    await extension.activate();
    activationMs = Date.now() - started;
    if (!extension.isActive) problems.push("activate() 未完成");
  }

  // 以扩展自己的 package.json 为唯一清单：新增命令忘了注册会在这里变红。
  const registered = await vscode.commands.getCommands(true);
  const declared = (extension?.packageJSON?.contributes?.commands ?? []).map((entry) => entry.command);
  for (const command of declared) {
    if (!registered.includes(command)) problems.push(`缺少命令 ${command}`);
  }

  // Copilot Chat 集成（T107/T108）：这里问的是"真机里到底注册上没有"，
  // 单测只能证明桩路径，证明不了贡献点与宿主 API 真的生效。
  // 宿主没有 `lm`/`chat` 时实现按设计静默跳过（见 proposal §5.2），所以两种缺失都只记 note。
  if (extension?.isActive) {
    const allTools = extension.packageJSON?.contributes?.languageModelTools ?? [];
    const participants = extension.packageJSON?.contributes?.chatParticipants ?? [];
    if (allTools.length > 0) {
      // 与实现用同一个降级谓词（`copilot/tools.ts` 也是看 registerTool）。
      if (typeof vscode.lm?.registerTool !== "function") {
        notes.push("宿主没有 lm.registerTool，跳过语言模型工具断言");
      } else {
        // `lm.tools` 列出**已注册**的工具，不做 `when` 过滤（实测 1.149），
        // 所以带 `when` 的工具只要已注册就会出现在这里；按名字全量断言。
        // 例外：`pi-bridge_subagent` 的 `when` 关了也照样注册，无需跳过。
        const declared = allTools.map((entry) => entry.name);
        const runtimeTools = (vscode.lm.tools ?? []).map((tool) => tool.name);
        for (const name of declared) {
          if (!runtimeTools.includes(name)) problems.push(`缺少语言模型工具 ${name}`);
        }
      }
    }
    if (participants.length > 0) {
      if (typeof vscode.chat?.createChatParticipant !== "function") {
        notes.push("宿主没有 chat API，@pi 参与者按设计跳过");
      } else {
        // 没有公开 API 能查询已注册的参与者：这里只能记一条 note，不假装验过。
        notes.push("@pi 参与者注册无公开 API 可查；是否被宿主拒绝由父进程的日志扫描给出");
      }
    }
  }
  if (problems.length === 0) {
    try {
      await vscode.commands.executeCommand("piBridge.openChat");
    } catch (error) {
      problems.push(`执行 openChat 失败：${error.message}`);
    }
  }

  // 干净环境（M03）：要求没有 pi 时"重新检测"也不能抛异常——
  // 引导页本身是界面，这里能自动化的是"路径不炸"。
  if (process.env.PI_BRIDGE_EXPECT_MISSING_PI === "1") {
    try {
      await vscode.commands.executeCommand("piBridge.detectPi");
    } catch (error) {
      problems.push(`无 pi 时 detectPi 抛错：${error.message}`);
    }
  }

  const result = { ok: problems.length === 0, problems, notes, activationMs };
  fs.writeFileSync(process.env.PI_BRIDGE_SMOKE_RESULT, JSON.stringify(result));
  if (!result.ok) throw new Error(problems.join("; "));
};
