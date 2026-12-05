import { gzipSync } from "node:zlib";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

// 体积预算（docs/performance.md §1.7）：extension ≤ 1.5MB，webview gzip ≤ 400KB。
const EXTENSION_BUDGET = 1.5 * 1024 * 1024;
const WEBVIEW_GZIP_BUDGET = 400 * 1024;

/** 递归列出目录下的文件（webview 产物只有一层 assets）。 */
async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(path)));
    else out.push(path);
  }
  return out;
}

/** 体积校验入口：超预算时以非零码退出，CI 直接失败。 */
async function main() {
  const failures = [];
  const extensionSize = (await stat("dist/extension.js")).size;
  console.log(`dist/extension.js  ${(extensionSize / 1024).toFixed(1)} KB / 1536 KB`);
  if (extensionSize > EXTENSION_BUDGET) failures.push("extension.js 超过 1.5MB");

  const guardSize = (await stat("dist/pi-guard.js")).size;
  console.log(`dist/pi-guard.js   ${(guardSize / 1024).toFixed(1)} KB`);
  if (guardSize > 256 * 1024) failures.push("pi-guard.js 超过 256KB");

  // 每个 pi 进程都会加载这几个 shim：单独设预算，避免悄悄变大。
  const vscodeShimSize = (await stat("dist/pi-bridge-vscode.js")).size;
  console.log(`dist/pi-bridge-vscode.js  ${(vscodeShimSize / 1024).toFixed(1)} KB`);
  if (vscodeShimSize > 256 * 1024) failures.push("pi-bridge-vscode.js 超过 256KB");

  const files = await listFiles("dist/webview");
  let gzipTotal = 0;
  for (const file of files) {
    if (!file.endsWith(".js") && !file.endsWith(".css")) continue;
    gzipTotal += gzipSync(await readFile(file)).length;
  }
  console.log(`webview gzip      ${(gzipTotal / 1024).toFixed(1)} KB / 400 KB`);
  if (gzipTotal > WEBVIEW_GZIP_BUDGET) failures.push("webview bundle 超过 400KB(gzip)");

  if (failures.length > 0) {
    for (const failure of failures) console.error(`✗ ${failure}`);
    process.exit(1);
  }
  console.log("✓ 体积预算达标");
}

await main();
