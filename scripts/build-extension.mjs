import { readFile, rm } from "node:fs/promises";
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const sourcemap = watch || process.argv.includes("--sourcemap") || process.env.PI_BRIDGE_SOURCEMAP === "1";

/**
 * extension host 产物：单文件 CommonJS，`vscode` 保持 external。
 * 不打包 webview 依赖，只打 Node 侧代码。
 */
const options = {
  entryPoints: ["src/extension/activate.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  sourcemap,
  minify: !watch,
  logLevel: "info",
};

/**
 * pi 进程内运行的 guard 扩展：ESM（`export default`），由 pi 用 jiti 加载。
 * 不依赖 vscode，纯 Node builtins。
 */
const guardOptions = {
  entryPoints: ["src/pi-guard/extension.ts"],
  outfile: "dist/pi-guard.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap,
  minify: !watch,
  logLevel: "info",
};

/**
 * 构建期把产物文件名注入 shim：`tool-owner.ownBundleName()` 用它判断“是不是自己注册的工具”，
 * 改名后不会静默让位或撞同名冲突（T142）。
 */
const shimOptions = (entryPoints, outfile) => ({
  entryPoints,
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap,
  minify: !watch,
  logLevel: "info",
  define: { __PI_BRIDGE_SHIM_BUNDLE__: JSON.stringify(outfile.replace(/^dist\//, "")) },
});

/**
 * 注入 pi 的命令 shim：纯声明，ESM，无依赖，由宿主以第二个 `-e` 加载。
 * 与 guard 分开构建，两者互不依赖（guard 可单独关闭，命令可单独关闭）。
 */
const askOptions = shimOptions(["src/pi-bridge-ask/extension.ts"], "dist/pi-bridge-ask.js");

const agentOptions = shimOptions(["src/pi-bridge-agent/extension.ts"], "dist/pi-bridge-agent.js");

const vscodeOptions = shimOptions(["src/pi-bridge-vscode/extension.ts"], "dist/pi-bridge-vscode.js");

if (!watch) {
  // 清掉上一次构建的残留（尤其是 debug 构建的 .map），避免打进 vsix。
  await rm("dist/extension.js", { force: true });
  await rm("dist/extension.js.map", { force: true });
  await rm("dist/pi-guard.js.map", { force: true });
  await rm("dist/pi-bridge-agent.js", { force: true });
  await rm("dist/pi-bridge-agent.js.map", { force: true });
  await rm("dist/pi-bridge-ask.js", { force: true });
  await rm("dist/pi-bridge-ask.js.map", { force: true });
  await rm("dist/pi-bridge-vscode.js", { force: true });
  await rm("dist/pi-bridge-vscode.js.map", { force: true });
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  const guardCtx = await context(guardOptions);
  await guardCtx.watch();
  const agentCtx = await context(agentOptions);
  await agentCtx.watch();
  const askCtx = await context(askOptions);
  await askCtx.watch();
  const vscodeCtx = await context(vscodeOptions);
  await vscodeCtx.watch();
  console.log(
    "[build:extension] watching src/extension + src/pi-guard + src/pi-bridge-agent + src/pi-bridge-ask + src/pi-bridge-vscode",
  );
} else {
  await build(options);
  await build(guardOptions);
  await build(agentOptions);
  await build(askOptions);
  await build(vscodeOptions);
  // 自检：产物里必须含注入的自身文件名、且不能残留另外两个 bundle 名（否则无法证明 define 生效，T142）。
  const shimBundles = [askOptions, agentOptions, vscodeOptions].map((options) =>
    options.outfile.replace(/^dist\//, ""),
  );
  for (const options of [askOptions, agentOptions, vscodeOptions]) {
    const bundleName = options.outfile.replace(/^dist\//, "");
    const text = (await readFile(options.outfile, "utf8")).replace(/^\/\/# sourceMappingURL=.*$/gm, "");
    if (!text.includes(JSON.stringify(bundleName))) {
      throw new Error(`${options.outfile} 缺少构建期注入的自身产物名 ${bundleName}`);
    }
    for (const other of shimBundles) {
      if (other !== bundleName && text.includes(other)) {
        throw new Error(`${options.outfile} 仍包含回退表 ${other}，无法证明 define 生效`);
      }
    }
  }
}
