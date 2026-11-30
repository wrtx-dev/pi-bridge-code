/**
 * 启动一个独立的"扩展开发宿主"窗口（不经过 VS Code 的调试器）。
 *
 * 为什么不用 F5：本机这份 VS Code 的 extensionHost 调试启动会在约 1.3s 时
 * 以 exit code 6 退出（`main.log` 可见），干净 profile 不复现，加上
 * `--disable-extensions` 也仍然如此，暂时无解。用普通启动即可稳定开发。
 *
 * 特点：
 * - 独立的 user-data-dir（默认 `<仓库>/.dev-profile`），不与日常窗口抢单例锁
 * - `--disable-extensions`：只加载本扩展与内置扩展
 * - 打开仓库目录，活动栏直接出现 Pi Bridge
 *
 * 用法：npm run dev:host [-- --profile <目录>]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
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
const profileFlag = process.argv.indexOf("--profile");
const profile = profileFlag > -1 ? process.argv[profileFlag + 1] : join(root, ".dev-profile");
if (!profile) {
  console.error("--profile 需要跟一个目录");
  process.exit(1);
}
await mkdir(profile, { recursive: true });

const args = [
  root,
  `--extensionDevelopmentPath=${root}`,
  "--disable-extensions",
  "--new-window",
  "--skip-welcome",
  "--skip-release-notes",
  `--user-data-dir=${profile}`,
];

const child = spawn(executable, args, { detached: true, stdio: "ignore" });
child.unref();

console.log("已启动开发宿主窗口（独立 profile，不加载其它扩展）：");
console.log(`  profile: ${profile}`);
console.log(`  扩展目录: ${root}`);
console.log("改完代码后：npm run build → 在开发宿主窗口执行 “Developer: Reload Window”。");
