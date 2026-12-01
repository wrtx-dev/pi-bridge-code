/**
 * 打包产物白名单校验：防止本地截图/源码/测试混进 vsix。
 *
 * 用 `vsce ls` 的文件清单做断言（不解析 zip），CI 在 `npm run package` 之后执行。
 */
import { execFileSync } from "node:child_process";

const output = execFileSync("npx", ["vsce", "ls", "--no-dependencies"], { encoding: "utf8" });
const files = output
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith("#"));

const problems = [];
const forbidden = [
  /^[^/]+\.png$/i, // 根目录截图
  /^[^/]+\.vsix$/i,
  /^src\//,
  /^test\//,
  /^docs\//,
  /^scripts\//,
  /^node_modules\//,
  /^dist-bench\//,
  /^assets\/README\.md$/,
  /^assets\/icon-512\.png$/,
  /^assets\/icon\.svg$/,
  /\.map$/,
];
for (const file of files) {
  if (forbidden.some((pattern) => pattern.test(file))) problems.push(file);
}

// 运行所需的最小集合：manifest、两份 nls 文案、两个入口、webview 产物、图标。
for (const required of [
  "package.json",
  "package.nls.json",
  "package.nls.zh-cn.json",
  "dist/extension.js",
  "dist/pi-guard.js",
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
]) {
  if (!files.includes(required)) problems.push(`缺少 ${required}`);
}

if (problems.length > 0) {
  console.error("vsix 内容不合规：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`✓ vsix 白名单通过（${files.length} 个文件）`);
