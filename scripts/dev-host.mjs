/**
 * 启动一个独立的"扩展开发宿主"窗口（不经过 VS Code 的调试器）。
 *
 * 为什么不用 F5：本机这份 VS Code 的 extensionHost 调试启动会在约 1.3s 时
 * 以 exit code 6 退出（`main.log` 可见），干净 profile 不复现，加上
 * `--disable-extensions` 也仍然如此，暂时无解。用普通启动即可稳定开发。
 *
 * 特点：
 * - 独立的 user-data-dir（默认 `~/.pi-bridge-dev-profile`），不与日常窗口抢单例锁；
 *   **绝不能放在被打开的工作区里**——VS Code 会监听自己的用户数据目录（日志、SQLite、缓存），
 *   自监听会导致长时间任务、卡死甚至窗口消失
 * - 独立的 extensions-dir（`<profile>/extensions`），不会动到你日常的扩展目录
 * - `--disable-extensions`：只加载本扩展与内置扩展
 * - 打开仓库目录，活动栏直接出现 Pi Bridge
 *
 * 用法：
 *   npm run dev:host                     # 普通开发宿主
 *   npm run dev:host -- --inspect        # 扩展宿主停在 9229，等调试器 attach
 *   npm run dev:host -- --inspect --port 9339
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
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
const inspectFlag = process.argv.indexOf("--inspect");
const portFlag = process.argv.indexOf("--port");
const inspectPort = portFlag > -1 ? (process.argv[portFlag + 1] ?? "9229") : "9229";
const profileFlag = process.argv.indexOf("--profile");
const profile = profileFlag > -1 ? process.argv[profileFlag + 1] : join(homedir(), ".pi-bridge-dev-profile");
if (!profile) {
  console.error("--profile 需要跟一个目录");
  process.exit(1);
}

// 自监听保护：用户数据目录落在工作区里会让 VS Code 监视自己，直接拒绝启动。
const resolvedProfile = profile.startsWith("~") ? join(homedir(), profile.slice(2)) : profile;
if (resolvedProfile === root || resolvedProfile.startsWith(`${root}/`)) {
  console.error("开发 profile 不能放在被打开的工作区内（VS Code 会监听自己的数据目录）：");
  console.error(`  profile: ${resolvedProfile}`);
  console.error(`  workspace: ${root}`);
  process.exit(1);
}
/**
 * 同一 user-data-dir 只允许一个实例：已有实例时 CLI 会把参数转发给旧窗口，
 * `--inspect` 之类启动参数会被默默忽略。这里提前检查并给出明确提示。
 */
function findRunningHost(profile) {
  if (process.platform === "win32") return [];
  try {
    const output = execFileSync("ps", ["-eo", "pid=,command="], { encoding: "utf8" });
    return output
      .split("\n")
      .filter((line) => line.includes(`--user-data-dir=${profile}`) && !line.includes("--type="));
  } catch {
    return [];
  }
}

await mkdir(join(resolvedProfile, "User"), { recursive: true });

const running = findRunningHost(resolvedProfile);
if (running.length > 0) {
  if (inspectFlag > -1) {
    console.error("开发宿主已在运行，无法再开启 --inspect。先关闭那个窗口再重试：");
    for (const line of running.slice(0, 3)) console.error(`  ${line.trim().slice(0, 160)}`);
    process.exit(1);
  }
  console.log("开发宿主已在运行，直接切换到那个窗口即可（没有新开窗口）。");
  console.log(`  profile: ${resolvedProfile}`);
  process.exit(0);
}

// 独立 profile 没有用户的语言包与设置；把扩展自身语言固定成中文，
// 免得开发时看到的 UI 和你日常窗口不一致（VS Code 外壳仍是英文）。
const settingsPath = join(resolvedProfile, "User", "settings.json");
if (!existsSync(settingsPath)) {
  await writeFile(settingsPath, `${JSON.stringify({ "piBridge.language": "zh-CN" }, null, 2)}\n`, "utf8");
}

const args = [
  root,
  `--extensionDevelopmentPath=${root}`,
  "--disable-extensions",
  "--new-window",
  "--skip-welcome",
  "--skip-release-notes",
  `--user-data-dir=${resolvedProfile}`,
  `--extensions-dir=${join(resolvedProfile, "extensions")}`,
];

// 不在 --disable-extensions 之外再开 `--inspect-extensions`：这里显式用 brk 版本，
// 让扩展宿主在加载扩展之前停住，便于在源码里下断点（attach 后自动继续）。
if (inspectFlag > -1) args.push(`--inspect-brk-extensions=${inspectPort}`);

const child = spawn(executable, args, { detached: true, stdio: "ignore" });
child.unref();

console.log("已启动开发宿主窗口（独立 profile，不加载其它扩展）：");
console.log(`  profile: ${resolvedProfile}`);
console.log(`  扩展目录: ${root}`);
if (inspectFlag > -1) {
  console.log(`扩展宿主已暂停，等待调试器 attach 到 127.0.0.1:${inspectPort}`);
  console.log('在本仓库窗口的“运行和调试”里选择 “Attach to Dev Host”，再按 F5。');
}
console.log("改完代码后：npm run build → 在开发宿主窗口执行 “Developer: Reload Window”。");
