/**
 * 启动一个独立的"扩展开发宿主"窗口（不经过 VS Code 的调试器）。
 *
 * 调试时先以普通模式启动独立宿主，再开启 inspector 供 F5 attach。
 * 避免 extensionHost launch 和 inspector break 在 macOS AppKit 初始化阶段暂停。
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
 *   npm run dev:host -- --inspect        # 开启 9229 inspector，供调试器 attach
 *   npm run dev:host -- --inspect --wait # 等 9229 可连接后退出（供 preLaunchTask 用）
 *   npm run dev:host -- --inspect --break # 扩展宿主停在启动处（启动断点用；需手动 resume）
 *   npm run dev:host -- --trace          # 开启启动诊断日志与 VS Code trace 日志
 *   npm run dev:host -- --inspect --port 9339
 */
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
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
const waitFlag = process.argv.indexOf("--wait");
const breakFlag = process.argv.indexOf("--break");
const portFlag = process.argv.indexOf("--port");
const inspectPort = portFlag > -1 ? (process.argv[portFlag + 1] ?? "9229") : "9229";
// 诊断日志只在显式要求时启用（--trace 或 PI_BRIDGE_TRACE=1），普通开发不写盘。
const traceFlag = process.argv.indexOf("--trace") > -1 || process.env.PI_BRIDGE_TRACE === "1";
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

const diagnosticsDir = join(resolvedProfile, "diagnostics");
const diagnosticsPath = join(diagnosticsDir, "launcher.log");
await mkdir(join(resolvedProfile, "User"), { recursive: true });
if (traceFlag) await mkdir(diagnosticsDir, { recursive: true });

/** 追加一条本地启动记录；仅在 --trace 时写盘，写入失败不影响启动。 */
async function logDiagnostic(event, details = {}) {
  if (!traceFlag) return;
  const record = { timestamp: new Date().toISOString(), event, ...details };
  try {
    await appendFile(diagnosticsPath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    console.error(`无法写入开发诊断日志: ${diagnosticsPath}`);
  }
}

const running = findRunningHost(resolvedProfile);
if (running.length > 0) {
  // attach 场景：宿主已经在跑且 inspector 可连接 → 直接复用（Reload 后再次 F5 会走到这里）。
  if (inspectFlag > -1 && waitFlag > -1) {
    try {
      const response = await fetch(`http://127.0.0.1:${inspectPort}/json/list`);
      if (response.ok) {
        console.log(`复用已运行的开发宿主 inspector: 127.0.0.1:${inspectPort}`);
        await logDiagnostic("host:reuse-inspector", { port: inspectPort, processes: running.length });
        process.exit(0);
      }
    } catch {
      // inspector 不在，走下面的报错分支。
    }
  }
  if (inspectFlag > -1 && waitFlag > -1) {
    // 窗口意外关闭时，macOS 可能留下仍占用 user-data-dir 的 Code 主进程；
    // 只回收命令行明确绑定到本开发 profile 的主进程，避免 F5 被孤儿进程卡住。
    for (const line of running) {
      const pid = Number(line.trim().split(/\s+/, 1)[0]);
      if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // 进程可能在检查后自行退出。
        }
      }
    }
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && findRunningHost(resolvedProfile).length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (findRunningHost(resolvedProfile).length > 0) {
      console.error("无法回收已退出窗口留下的开发宿主进程，请在活动监视器结束该 profile 对应的 Code 进程后重试。");
      process.exit(1);
    }
    console.log("已回收上次残留的开发宿主进程，继续启动调试宿主。");
    await logDiagnostic("host:reclaimed-stale-processes", { count: running.length });
  } else if (inspectFlag > -1) {
    console.error("开发宿主已在运行，无法再开启 --inspect。先关闭那个窗口再重试：");
    for (const line of running.slice(0, 3)) console.error(`  ${line.trim().slice(0, 160)}`);
    process.exit(1);
  }
  if (findRunningHost(resolvedProfile).length > 0) {
    console.log("开发宿主已在运行，直接切换到那个窗口即可（没有新开窗口）。");
    console.log(`  profile: ${resolvedProfile}`);
    process.exit(0);
  }
}

// 独立 profile 没有用户的语言包与设置；把扩展自身语言固定成中文，
// 免得开发时看到的 UI 和你日常窗口不一致（VS Code 外壳仍是英文）。
const settingsPath = join(resolvedProfile, "User", "settings.json");
if (!existsSync(settingsPath)) {
  await writeFile(settingsPath, `${JSON.stringify({ "piBridge.language": "zh-CN" }, null, 2)}\n`, "utf8");
}

const args = [
  `--extensionDevelopmentPath=${root}`,
  "--disable-extensions",
  "--new-window",
  "--skip-welcome",
  "--skip-release-notes",
  `--user-data-dir=${resolvedProfile}`,
  `--extensions-dir=${join(resolvedProfile, "extensions")}`,
  root,
];

// trace 日志只用于排查启动问题，普通开发不开启（否则日志量很大）。
if (traceFlag) args.splice(args.length - 1, 0, "--log", "trace");

// 默认用非暂停式 inspector：attach 后直接接上正在运行的扩展宿主。
// 需要命中激活阶段的断点时显式加 `--break`（会停在启动处，等调试器 resume）。
if (inspectFlag > -1) {
  args.push(breakFlag > -1 ? `--inspect-brk-extensions=${inspectPort}` : `--inspect-extensions=${inspectPort}`);
}

const logFd = traceFlag ? openSync(diagnosticsPath, "a", 0o600) : "ignore";
await logDiagnostic("host:launch-requested", {
  executable,
  profile: resolvedProfile,
  extensionDevelopment: root,
  inspectPort: inspectFlag > -1 ? inspectPort : null,
  args,
});
const child = spawn(executable, args, { detached: true, stdio: ["ignore", logFd, logFd] });
if (traceFlag) closeSync(logFd);
let childExit = null;
child.on("error", (error) => {
  void logDiagnostic("host:spawn-error", { error: error.message });
  childExit = { error: error.message };
});
child.on("exit", (code, signal) => {
  childExit = { code, signal };
  void logDiagnostic("host:child-exit", childExit);
});
child.unref();

await logDiagnostic("host:spawned", { pid: child.pid ?? null });
console.log("已启动开发宿主窗口（独立 profile，不加载其它扩展）：");
console.log(`  profile: ${resolvedProfile}`);
console.log(`  扩展目录: ${root}`);
if (inspectFlag > -1) {
  console.log(
    breakFlag > -1
      ? `扩展宿主已停在启动处，等待调试器 attach 到 127.0.0.1:${inspectPort}`
      : `扩展宿主 inspector 已开启（127.0.0.1:${inspectPort}），等调试器 attach`,
  );
  console.log('在本仓库窗口的“运行和调试”里选择 “Attach to Dev Host”，再按 F5。');
}
if (traceFlag) console.log(`启动诊断日志: ${diagnosticsPath}`);
console.log("改完代码后：npm run build → 在开发宿主窗口执行 “Developer: Reload Window”。");

// 供 attach 配置的 preLaunchTask 使用：等 inspector 真正可连接后再退出，
// 这样 F5 的顺序是"构建 → 启动宿主 → attach"。
if (inspectFlag > -1 && waitFlag > -1) {
  await logDiagnostic("inspector:wait-start", { port: inspectPort });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (childExit) {
      await logDiagnostic("inspector:host-exited-before-ready", childExit);
      console.error(
        traceFlag
          ? `开发宿主在 inspector 就绪前已退出；详见 ${diagnosticsPath}`
          : "开发宿主在 inspector 就绪前已退出；加 --trace 重跑可留下启动日志",
      );
      process.exit(1);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${inspectPort}/json/list`);
      if (response.ok) {
        console.log(`inspector ready: 127.0.0.1:${inspectPort}`);
        process.exit(0);
      }
    } catch {
      // 端口还没起来，继续等。
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await logDiagnostic("inspector:timeout", { port: inspectPort, childExit });
  console.error(
    traceFlag
      ? `等待 ${inspectPort} 超时；开发宿主启动日志：${diagnosticsPath}`
      : `等待 ${inspectPort} 超时；加 --trace 重跑可留下启动日志`,
  );
  process.exit(1);
}
