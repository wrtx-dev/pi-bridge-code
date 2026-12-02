/**
 * 干净环境安装冒烟（M03）：把**市场上发的那个 vsix**装进临时 profile，
 * 用一把洗掉 `pi` 的 PATH 启动 VS Code，确认扩展能激活、命令可执行、不报错。
 *
 * 用法：
 *   npm run smoke:installed                 # 用仓库里最新的 pi-bridge-*.vsix
 *   npm run smoke:installed -- path/to.vsix # 指定产物（例如从市场下载的包）
 *
 * 与 smoke:vscode 的区别：那个用 `--extensionDevelopmentPath` 跑源码，
 * 这个走「安装 → 启动」的真实路径，验证的是打包产物本身。
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const candidates = [
  process.env.VSCODE_EXECUTABLE,
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
  "/usr/share/code/code",
  "code",
].filter(Boolean);
const executable = candidates.find((candidate) => candidate === "code" || existsSync(candidate));
if (!executable) {
  console.error("找不到 VS Code：设置 VSCODE_EXECUTABLE 指向可执行文件");
  process.exit(1);
}

/** 选一个 vsix：命令行参数优先，否则取仓库里**修改时间最新**的。 */
function pickVsix() {
  const fromArg = process.argv[2];
  if (fromArg) return fromArg;
  const files = readdirSync(process.cwd()).filter((name) => name.endsWith(".vsix"));
  if (files.length === 0) {
    console.error("仓库里没有 vsix：先跑 npm run package，或传入路径");
    process.exit(1);
  }
  // 不能按文件名字典序：0.0.9 会排在 0.0.10 后面（之前冒烟因此测了旧包）。
  return files
    .map((name) => ({ name, mtime: statSync(name).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0].name;
}

const vsix = pickVsix();
const temp = await mkdtemp(join(tmpdir(), "pi-bridge-installed-"));
const userDataDir = join(temp, "user");
const extensionsDir = join(temp, "ext");
const resultFile = join(temp, "result.json");

// VS Code 的测试运行器只在「开发扩展」模式下加载，所以给一个空壳 harness：
// 真正被测的扩展仍然来自上面安装的那个 vsix。
const harnessDir = join(temp, "harness");
await mkdir(harnessDir, { recursive: true });
await writeFile(
  join(harnessDir, "package.json"),
  JSON.stringify(
    {
      name: "pi-bridge-smoke-harness",
      displayName: "Pi Bridge smoke harness",
      version: "0.0.1",
      publisher: "pibridge-smoke",
      engines: { vscode: "^1.95.0" },
      main: "./extension.js",
    },
    null,
    2,
  ),
);
await writeFile(join(harnessDir, "extension.js"), "module.exports = {};\n");

/** 装扩展：CLI 会写进临时 extensions 目录，不影响日常安装。 */
const install = spawnSync(
  executable,
  [
    "--install-extension",
    vsix,
    "--force",
    "--user-data-dir",
    userDataDir,
    "--extensions-dir",
    extensionsDir,
  ],
  { encoding: "utf8" },
);
if (install.status !== 0) {
  console.error("安装 vsix 失败：\n" + (install.stdout ?? "") + (install.stderr ?? ""));
  process.exit(1);
}

// 洗掉 PATH 与所有 pi 相关变量：模拟"干净机器上没有 pi"。
const cleanEnv = { ...process.env, PI_BRIDGE_SMOKE_RESULT: resultFile, PI_BRIDGE_EXPECT_MISSING_PI: "1" };
for (const key of ["PI_BIN", "PI_CODING_AGENT_SESSION_DIR", "PI_BRIDGE_GUARD_CONFIG", "PI_BRIDGE_GUARD_CONFIG_FILE"]) {
  delete cleanEnv[key];
}
cleanEnv.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

const child = spawn(
  executable,
  [
    "--extensionDevelopmentPath",
    harnessDir,
    "--extensionTestsPath",
    join(process.cwd(), "test", "smoke", "extension-smoke.cjs"),
    "--user-data-dir",
    userDataDir,
    "--extensions-dir",
    extensionsDir,
    "--disable-gpu",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-sandbox",
  ],
  { stdio: ["ignore", "pipe", "pipe"], env: cleanEnv },
);

let output = "";
child.stdout.on("data", (chunk) => (output += chunk));
child.stderr.on("data", (chunk) => (output += chunk));

// macOS 的 CLI 壳把 app 起在后台就退出，只能轮询结果文件。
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
  console.error(output.split("\n").slice(-40).join("\n"));
  console.error(`冒烟失败：没有产出结果文件（${vsix}）`);
  process.exit(1);
}
if (!result.ok) {
  console.error(`干净环境冒烟失败（${vsix}）：\n- ${result.problems.join("\n- ")}`);
  process.exit(1);
}

const timing = typeof result.activationMs === "number" ? `，activate ${result.activationMs}ms` : "";
console.log(`✓ 安装包冒烟通过（${vsix}）：无 pi 环境下激活正常、视图与命令齐全${timing}`);
