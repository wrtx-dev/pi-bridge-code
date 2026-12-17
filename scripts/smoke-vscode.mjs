/**
 * 用本机已安装的 VS Code 跑一次真实冒烟（不下载、不进 CI）。
 *
 * 用法：npm run smoke:vscode
 * 会短暂打开一个使用临时 profile 的 VS Code 窗口，跑完自动退出，
 * 不读写你日常的配置与扩展目录。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, open, readdir, readFile, stat } from "node:fs/promises";
import { Buffer } from "node:buffer";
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

if (!result) {
  child.kill("SIGKILL");
  // 没有结果文件说明扩展宿主没跑到测试入口，直接打印原始输出便于排查。
  console.error(output.split("\n").slice(-40).join("\n"));
  console.error("冒烟失败：没有产出结果文件（120s 超时）");
  process.exit(1);
}

/**
 * 读窗口日志里的"贡献点被拒"错误。
 *
 * 这类失败不会让 activate() 抛错（扩展点处理器只是 collector.error 然后丢弃），
 * 但会让功能静默不可用：例如 `chatParticipants[].locations` 在新版本受提案控制。
 * 所以冒烟必须看一眼日志。
 *
 * 注意：
 * - 只认带本扩展身份的命中（`renderer.log` 是全局日志，内置扩展的提案告警也在里面）；
 * - 同时扫 `renderer.log` 与 `exthost/exthost.log`（同一错误的落点因版本而异）；
 * - 找不到任何日志时返回 note，而不是当成"干净"。
 */
const CONTRIBUTION_ERRORS = [
  "CANNOT use API proposal",
  "must be declared in package.json",
  "CANNOT register participant",
  "CANNOT register tool",
  "CANNOT register participant without both id and name",
];

/** 逃逸成正则字面量。 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 本扩展的身份：publisher.name + 参与者 id + 工具名（改名/fork 后仍成立）。
 *
 * 派生 id 无条件计入；其余 needle（参与者 id、工具名）要求 ≥8 字符——这里是"任一命中"
 * 的 OR 匹配，把通用的短名加进来会把无关日志行一起拉进来。
 */
function identityMatcher(pkg) {
  const id = `${pkg.publisher ?? ""}.${pkg.name ?? ""}`;
  if (!pkg.publisher || !pkg.name) throw new Error("package.json 缺 publisher/name，无法推导扩展身份");
  const rest = [
    ...(pkg.contributes?.chatParticipants ?? []).map((participant) => participant.id),
    ...(pkg.contributes?.languageModelTools ?? []).map((tool) => tool.name),
  ].filter((needle) => typeof needle === "string" && needle.length >= 8);
  // 派生 id 无条件计入（短 publisher/name 也在内）；参与者 id / 工具名要求 ≥8 字符。
  // id 由上面的 throw 保证非空，所以 needles 不会退化成空正则（空正则会匹配任意行）。
  const needles = [id, ...rest];
  return new RegExp(needles.map(escapeRegExp).join("|"), "i");
}

/** 收集本窗口的日志文件（renderer + exthost）。 */
async function collectWindowLogs(userDataDir) {
  const logsRoot = join(userDataDir, "logs");
  const files = [];
  for (const session of await readdir(logsRoot).catch(() => [])) {
    for (const window of await readdir(join(logsRoot, session)).catch(() => [])) {
      if (!window.startsWith("window")) continue;
      for (const candidate of ["renderer.log", join("exthost", "exthost.log")]) {
        const path = join(logsRoot, session, window, candidate);
        if (existsSync(path)) files.push(path);
      }
    }
  }
  return files;
}

/**
 * 增量读新增日志（T112）：只读 size 增长的部分，不每轮重读整份文件。
 */
async function readLogDelta(files, offsets) {
  let text = "";
  let unreadable = 0;
  for (const file of files) {
    try {
      const info = await stat(file);
      let start = offsets.get(file) ?? 0;
      if (info.size < start) {
        start = 0;
        offsets.set(file, 0);
      }
      if (info.size <= start) continue;
      const length = info.size - start;
      const buffer = Buffer.alloc(length);
      const handle = await open(file, "r");
      try {
        const { bytesRead } = await handle.read(buffer, 0, length, start);
        offsets.set(file, start + bytesRead);
        text += buffer.subarray(0, bytesRead).toString("utf8");
      } finally {
        await handle.close();
      }
    } catch {
      unreadable += 1;
    }
  }
  return { text, unreadable };
}

/**
 * 读日志，并等到"扩展已加载"这行出现（避免读到文件但错误还没落盘）。
 *
 * @returns `settled` 表示看到了哨兵；`unreadable` 是读失败的文件数
 */
async function readSettledLogs(userDataDir) {
  // 无窗口日志时 2s 返回（旧为 5s，拖长冒烟，T112）。
  const deadline = Date.now() + 2_000;
  let files = [];
  let text = "";
  let settled = false;
  let unreadable = 0;
  const offsets = new Map();
  do {
    files = await collectWindowLogs(userDataDir);
    const delta = await readLogDelta(files, offsets);
    text += delta.text;
    unreadable += delta.unreadable;
    if (text.includes("Loading development extension")) {
      // 日志写入是异步 flush 的：命中哨兵后再等一拍，并重新收集文件（期间可能新建 exthost.log，T112）。
      await new Promise((resolve) => setTimeout(resolve, 500));
      files = await collectWindowLogs(userDataDir);
      const after = await readLogDelta(files, offsets);
      text += after.text;
      unreadable += after.unreadable;
      settled = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  return { files, settled, unreadable, lines: text.split("\n") };
}

/** 找出带本扩展身份的"贡献点被拒"行（含 schema 属性类报错）。 */
async function rejectedContributionErrors(userDataDir, pkg) {
  const identity = identityMatcher(pkg);
  const { files, settled, unreadable, lines } = await readSettledLogs(userDataDir);
  const hits = [];
  for (const line of lines) {
    if (!identity.test(line)) continue;
    const known = CONTRIBUTION_ERRORS.some((needle) => line.includes(needle));
    // 兜底：schema 层的 rejected contribution（VS Code 的文案不固定）。
    const schemaLevel =
      /contributes\.(chatParticipants|languageModelTools)/.test(line) &&
      /Unknown property|Missing property|additional properties|required/i.test(line);
    if (known || schemaLevel) hits.push(line.trim().slice(0, 220));
  }
  return { hits, files, settled, unreadable };
}

// 无论成功失败都扫一遍：失败时这两行日志恰恰是最有价值的上下文。
const logNotes = [];
let scanFailed = false;
let pkg = null;
let rejected = { hits: [], files: [], settled: false, unreadable: 0 };
try {
  pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  rejected = await rejectedContributionErrors(join(temp, "user"), pkg);
} catch (error) {
  scanFailed = true;
  logNotes.push(`日志扫描失败，贡献点未被检查：${error instanceof Error ? error.message : String(error)}`);
} finally {
  child.kill("SIGKILL");
}
if (!scanFailed) {
  if (rejected.files.length === 0) logNotes.push("未找到窗口日志，贡献点未被检查");
  else if (!rejected.settled) logNotes.push("已找到窗口日志但未见扩展加载哨兵，贡献点检查可能不完整");
  if (rejected.unreadable > 0) logNotes.push(`${rejected.unreadable} 个日志文件读取失败，贡献点检查可能不完整`);
}
for (const line of rejected.hits) console.error(`  log: ${line}`);

if (result.ok) {
  if (scanFailed) {
    console.error("冒烟失败：日志扫描失败，贡献点未校验");
    for (const note of logNotes) console.error(`  note: ${note}`);
    process.exit(1);
  }
  if (rejected.hits.length > 0) {
    console.error("冒烟失败：贡献点被宿主拒绝");
    for (const note of [...(result.notes ?? []), ...logNotes]) console.error(`  note: ${note}`);
    process.exit(1);
  }
  const timing = typeof result.activationMs === "number" ? `，activate ${result.activationMs}ms` : "";
  const unchecked = rejected.files.length === 0 ? "（贡献点未校验：无窗口日志）" : "";
  console.log(`✓ VS Code 冒烟通过：扩展注册、${pkg?.contributes?.commands?.length ?? "?"} 条命令、activate() 正常${timing}${unchecked}`);
  for (const note of [...(result.notes ?? []), ...logNotes]) console.log(`  note: ${note}`);
  process.exit(0);
}

console.error(`冒烟失败：\n- ${result.problems.join("\n- ")}`);
for (const note of [...(result.notes ?? []), ...logNotes]) console.error(`  note: ${note}`);
process.exit(1);
