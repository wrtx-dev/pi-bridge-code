/**
 * 在真实 VS Code 里跑的冒烟测试（由 scripts/smoke-vscode.mjs 启动）。
 *
 * 目的不是覆盖业务逻辑，而是回答一个单元测试回答不了的问题：
 * 清单里的视图容器、命令到底有没有被编辑器注册。
 */
const vscode = require("vscode");
const fs = require("fs");

const COMMANDS = [
  "piBridge.openChat",
  "piBridge.newSession",
  "piBridge.restartPi",
  "piBridge.detectPi",
  "piBridge.showOutput",
  "piBridge.openSettings",
];

exports.run = async () => {
  const problems = [];
  let activationMs = null;

  const extension = vscode.extensions.getExtension("pi-bridge.pi-bridge");
  if (!extension) {
    problems.push("扩展未注册：pi-bridge.pi-bridge");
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

  const commands = await vscode.commands.getCommands(true);
  for (const command of COMMANDS) {
    if (!commands.includes(command)) problems.push(`缺少命令 ${command}`);
  }
  if (problems.length === 0) {
    try {
      await vscode.commands.executeCommand("piBridge.openChat");
    } catch (error) {
      problems.push(`执行 openChat 失败：${error.message}`);
    }
  }

  const result = { ok: problems.length === 0, problems, activationMs };
  fs.writeFileSync(process.env.PI_BRIDGE_SMOKE_RESULT, JSON.stringify(result));
  if (!result.ok) throw new Error(problems.join("; "));
};
