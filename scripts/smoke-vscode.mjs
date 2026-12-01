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
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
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
    `--extensionDevelopmentPath=${root}`,
    `--extensionTestsPath=${join(root, "test", "smoke", "extension-smoke.cjs")}`,
    `--user-data-dir=${join(temp, "user")}`,
    `--extensions-dir=${join(temp, "ext")}`,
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

const timeout = setTimeout(() => {
  console.error("冒烟超时（120s），已强制结束");
  child.kill("SIGKILL");
}, 120_000);

const code = await new Promise((resolve) => child.on("exit", (exitCode) => resolve(exitCode ?? 1)));
clearTimeout(timeout);

let result = null;
try {
  result = JSON.parse(await readFile(resultFile, "utf8"));
} catch {
  // 没有结果文件说明扩展宿主没跑到测试入口，直接打印原始输出便于排查。
  console.error(output.split("\n").slice(-40).join("\n"));
  console.error("冒烟失败：没有产出结果文件");
  process.exit(1);
}

if (result.ok) {
  const timing = typeof result.activationMs === "number" ? `，activate ${result.activationMs}ms` : "";
  console.log(`✓ VS Code 冒烟通过：扩展注册、6 条命令、activate() 正常${timing}`);
  process.exit(0);
}

console.error(`冒烟失败（exit=${code}）：\n- ${result.problems.join("\n- ")}`);
process.exit(1);
