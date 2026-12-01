/**
 * 用本机已安装的 VS Code 跑一次真实冒烟（不下载、不进 CI）。
 *
 * 用法：npm run smoke:vscode
 * 会短暂打开一个使用临时 profile 的 VS Code 窗口，跑完自动退出，
 * 不读写你日常的配置与扩展目录。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const candidates = [
  process.env.VSCODE_EXECUTABLE,
  // macOS：app 包里的 CLI 壳（`Contents/MacOS/Code` 是 node 本体，不认这些参数）
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
  "/usr/share/code/code",
  "code",
].filter(Boolean);
const executable = candidates.find((candidate) => candidate === "code" || existsSync(candidate));
if (!executable) {
  console.error("找不到 VS Code：设置 VSCODE_EXECUTABLE 指向可执行文件");
  process.exit(1);
}

const root = process.cwd();
const temp = await mkdtemp(join(tmpdir(), "pi-bridge-smoke-"));
const resultFile = join(temp, "result.json");

const child = spawn(
  executable,
  [
    // 空格分隔：macOS 的 Code 启动器只认这种写法（`--flag=value` 会被当成坏选项）。
    "--extensionDevelopmentPath",
    root,
    "--extensionTestsPath",
    join(root, "test", "smoke", "extension-smoke.cjs"),
    "--user-data-dir",
    join(temp, "user"),
    "--extensions-dir",
    join(temp, "ext"),
    "--disable-gpu",
    // 与 F5 的隔离配置一致：只加载开发扩展与内置扩展。
    "--disable-extensions",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-sandbox",
  ],
  { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PI_BRIDGE_SMOKE_RESULT: resultFile } },
);

let output = "";
child.stdout.on("data", (chunk) => (output += chunk));
child.stderr.on("data", (chunk) => (output += chunk));

// macOS 的 CLI 壳把 app 起在后台并立刻退出，所以不能等子进程退出，
// 只能轮询结果文件（测试入口写盘）直到超时。
const deadline = Date.now() + 120_000;
let result = null;
while (Date.now() < deadline) {
  try {
    result = JSON.parse(await readFile(resultFile, "utf8"));
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
child.kill("SIGKILL");

if (!result) {
  // 没有结果文件说明扩展宿主没跑到测试入口，直接打印原始输出便于排查。
  console.error(output.split("\n").slice(-40).join("\n"));
  console.error("冒烟失败：没有产出结果文件（120s 超时）");
  process.exit(1);
}

if (result.ok) {
  const timing = typeof result.activationMs === "number" ? `，activate ${result.activationMs}ms` : "";
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  console.log(`✓ VS Code 冒烟通过：扩展注册、${pkg.contributes.commands.length} 条命令、activate() 正常${timing}`);
  process.exit(0);
}

console.error(`冒烟失败：\n- ${result.problems.join("\n- ")}`);
process.exit(1);
