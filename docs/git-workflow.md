# 协作流程：分支、提交、合并、发布

> 本文件是 `AGENTS.md` 的展开层。红线（"提交用中文"、"大步才 commit"、"先改契约"）在 `AGENTS.md §2` 的 R1–R8，这里是可执行细节。

## 1. 远端

远端地址由本地 `.git/config` 管理（`git remote -v` 可见），**不写入任何受版本控制的文件**，也不写入 `AGENTS.md`。这是与"不暴露机器/个人信息"同一条卫生规则（§8）。

获取仓库后如缺远端，按团队内部渠道获取地址后自行 `git remote add origin <url>`。

## 2. 分支模型

| 分支 | 用途 | 生命周期 |
| --- | --- | --- |
| `main` | 只存放已发布 / 待发布版本；进入 `main` 的提交必须已经过 `develop` 验证与评审 | 永久 |
| `develop` | 集成分支，功能合入的默认目标 | 永久 |
| `feature/<short-name>` | 单功能开发，**从 `develop` 切出**，完成后合回 `develop` | 用完即删 |
| `release/v<X.Y.Z>` | 版本发布线，**在 `main` 打 tag 时创建**，承接该版本后续修复 | 长期保留 |
| `hotfix/<short-name>` | 修复已发布版本，**从 `release/v<X.Y.Z>` 切出** | 用完即删 |

分支命名用小写短横线：`feature/extension-ui-drawer`、`hotfix/framing-unicode-split`。

## 3. 提交规范（中文）

格式：

```
<type>(<scope>): 中文摘要（不超过 50 字，动词开头，不加句号）
```

- `type` ∈ `feat|fix|refactor|docs|test|chore|build`。
- `scope` ∈ `rpc|session|webview|approval|context|config|assets|docs|repo`。
- **摘要与正文一律使用中文**（代码标识符、命令名、文件名保留原文）。例：
  - `feat(rpc): 支持 extension_ui_request 的抽屉形态渲染`
  - `fix(session): 修复会话切换后模型 chip 未刷新`
  - `docs(prototypes): 新增扩展交互层原型并同步图例`
- 正文说明：**为什么改**、**影响面**（协议 / 设置 / UI / 原型）、**如何验证**。正文可用列表。

## 4. 什么时候 commit

**不是每行代码都 commit，但每个"完整的步子"必须 commit。** 满足任一条件即提交：

1. 一个功能点可以独立运行了（哪怕还没接 UI）。
2. 一次大改完成（重构、依赖替换、协议层调整）。
3. 修好一个 bug 并补了回归用例。
4. 原型或契约文档的一次完整修订。
5. 一天结束时仍有未完成但可编译的工作 → 用 `wip(repo): ...` 暂存，并在合并前 squash。

不允许：把「功能 + 顺手重构 + 无关文档」塞进同一个提交；把明确坏掉的状态提交到 `develop`。

### 4.1 提交前门禁

每次 commit 前：四道门全绿 + 按 R13 用只读 subagent 审查 `git add -A` 后的 `git diff --cached`
（+ 受影响契约文档），直到没有未解决的 P0/P1/P2 再提交；任何文件改动后重新 `git add -A`，以暂存树重跑四道门与 review。提交说明正文按 `docs/engineering.md §4.1` 的模板写
`review: <role>/<轮次>/<结论或 No findings>`（模板与例外见 `docs/engineering.md §4.1`），详情写进 `docs/todo.md`
对应项证据列 + §4 变更记录一行。

### 4.2 提交后立即推送（红线 R12）

commit 不是终点，**推送才是**：

```bash
git push origin develop      # 或当前分支；release/main 同理
git push origin v0.0.1       # tag 单独推，GitHub 不会跟随分支自动带走
```

- 每个 commit 完成后立即推一次，不留本地堆积；本机丢，远程就没账本。
- 推送失败（远端有新提交、分支保护、无权限）必须当次解决或明确告知：先 `git pull --rebase`
  再推；确实推不上就在回复里写清原因，不允许默默攒着。
- 多人共用分支时先 rebase 再推；**不**对已推送的 `develop` / `main` / `release/*` 强推。
- 先跑四道门（`typecheck → lint → test → build`）并确认 R13 review 已过再推，推上去的就是可构建的状态。

## 5. 什么时候合并

**合并只在必要时进行，不要每次 commit 都合并。**

必须合并的时机：

| 时机 | 动作 |
| --- | --- |
| 一个 feature 分支的功能完成、本地自测与四道门通过 | 先按 R13 用只读 subagent 跑一次干净 review（`docs/engineering.md §4.1`），再 squash 合入 `develop` |
| 需要在别人的改动上继续做（避免长期分叉） | 把 `develop` merge 进自己的 feature 分支（不是反向） |
| 该版本要发布 | `develop` → `main`，`--no-ff` 保留合并点 |
| hotfix 完成 | `hotfix/*` → `release/*`，再同步 `develop` 与 `main` |

不需要合并的时机：功能还没跑通、只是一次中间提交、只是为了让分支"看起来新"。

合并方式：

- `feature/*` → `develop`：`git merge --squash`，保证 `develop` 历史线性、一个功能一个提交。
- `develop` → `main`、`hotfix` → `release`：`--no-ff`，保留可追溯的合并点。
- 冲突一律在 feature 分支内解决，不把冲突带进 `develop`。

## 6. 版本与发布

- 首个版本 **v0.0.1**；tag 形如 `v0.0.1`（带 `v`），与 `package.json` 的 `version`（不带 `v`）一致。
- 语义化版本：M1–M3 走 `0.0.x`，M4 起进入 `0.x.0`，对外 MVP 稳定后升 `1.0.0`。
- 发布产物（`.vsix`）只从 `main` 的 tag 构建。
- 每次发布更新 `CHANGELOG.md`，并在 tag 注释里写变更摘要。
- 打 tag 的同时创建 `release/v<X.Y.Z>`，两者指向同一提交；后续 patch 的 tag 只打在 `main`，`release` 分支跟进同一提交。
- hotfix 流程：`release/v<X.Y.Z>` → `hotfix/x` → 合回 `release` → `develop` → `main`，`main` 打新 patch tag。

## 7. 发布到 VS Code Marketplace

### 7.1 前置

| 项 | 要求 |
| --- | --- |
| 发布者 | 在 Marketplace 注册 publisher，`package.json` 的 `publisher` 字段与之完全一致；扩展 ID 形如 `<publisher>.pi-bridge` |
| 名称 | `name` 必须是 `pi-bridge`（不是仓库目录名），`displayName` 必须是 `Pi Bridge`（不翻译、不改大小写，见 `AGENTS.md §1.1`） |
| 凭据 | Azure DevOps PAT（Marketplace 权限），通过 `VSCE_PAT` 环境变量注入；**永不写入仓库、日志、CI 配置文件** |
| 清单 | `name` `displayName` `description` `version` `publisher` `engines.vscode` `icon` `categories` `repository` `license` 全部填写 |
| 图标 | `assets/icon-128.png`（≥128×128，PNG） |
| 许可证 | 见 `LICENSE`（MIT，与 pi 一致） |
| README | 市场页正文用英文 `README.md`（安装 / 环境要求 / 已知限制三节齐备），中文版在 `README.zh-CN.md`，两版互相链接；**不贴原型图**，界面截图只用真实截图（`docs/todo.md §3`） |

### 7.2 发布步骤

```bash
sh scripts/render-icons.sh          # 确认图标与真源一致
npm run typecheck && npm run lint && npm test && npm run build
npx vsce package --no-dependencies   # 生成 pi-bridge-<version>.vsix
npx vsce publish --no-dependencies   # 读取 VSCE_PAT
```

- 预发布（Pre-release）用于给早期用户试新功能：`vsce publish --pre-release`，版本号保持主线，界面上标注 Pre-release。
- 首次上架前用 `npx vsce ls` 检查打包内容，确认没有 `node_modules` 冗余、日志、`.env`、fixture 大文件。
- 发布后立刻检查：市场页图标/README 渲染、安装后激活无报错、首次打开引导页正常。

### 7.3 检查单

- [ ] `version` 与 `main` 上的 tag 一致
- [ ] `CHANGELOG.md` 有对应条目
- [ ] `npx vsce ls` 产物 ≤ 15MB，无多余文件
- [ ] 干净环境（无 pi）安装后显示引导页而非报错
- [ ] `LICENSE`、`README.md`、`CHANGELOG.md` 都在包内
- [ ] `publish.yml` 的冒烟步骤通过（或明确以 `run_smoke=false` 跳过并记录原因）

## 7.1 GitHub Actions 发布（OIDC，无 PAT）

首选：Marketplace 的 trusted publishing + GitHub Actions OIDC。

1. 在 Marketplace publisher 页面配置 trusted publishing：
   - Repository：`wrtx-dev/pi-bridge-code`
   - Workflow：`publish.yml`
   - 按 Marketplace 要求选择分支/环境
2. 工作流 `.github/workflows/publish.yml` 使用 `permissions: id-token: write`，
   通过 `npx vsce publish --oidc` 换取 15 分钟会话令牌。
3. 在 Actions 页面手动 Run workflow：
   - `pre_release=true` → beta / pre-release
   - `pre_release=false` → stable
   - `run_smoke=true`（默认）→ 发布前先跑真实 VS Code 冒烟；冒烟失败则不发布
4. 工作流会依次跑 typecheck / lint / test / build / package / check:package，
   再下载 linux-x64 的 VS Code（解压到 `$RUNNER_TEMP`，**不进仓库**）+ xvfb 跑 `npm run smoke:vscode`，全绿才发布。
5. 发布的是**已审计的 vsix**（`vsce publish --packagePath`），不让 vsce 现场重新打包——
   现场重打包会绕过 `check:package` 的白名单（历史上把 `.vscode-linux` 打进包，市场警告 3227 files）。
6. **pre-release 必须用 `vsce package --pre-release` 打**：`publish --packagePath --pre-release` 会校验
   vsixmanifest 里的 `Microsoft.VisualStudio.Code.PreRelease`，稳定包直接发布 pre-release 会报错。

本地 PAT 发布只作为应急路径，不再是默认流程。

## 8. 信息卫生

> 例外：扩展的**公开产品仓库地址**（`package.json` 的 `repository` / `homepage` / `bugs`）是发布所需元数据，可以入库；
> 个人账号、私人邮箱、主机名、家目录绝对路径、访问令牌仍然一律禁止。

- 受版本控制的文件里**不得**出现：开发者账号、邮箱、主机名、家目录绝对路径、远端仓库地址、PAT。
- Git 身份只存在于仓库本地 `.git/config`（`git config user.name` / `user.email`）。
- 示例路径统一用占位：`<agent-dir>`、`<workspace>`、`/Users/x/...`、`C:\Users\x\...`。
- 提交前快速自查：

```bash
git diff --cached | grep -nEi "users/[a-z0-9._-]+|@[a-z0-9.-]+\.(com|cn|org)|https://github.com/" || true
```

命中即需脱敏（示例文件、`docs/` 与 `assets/` 都不例外）。
