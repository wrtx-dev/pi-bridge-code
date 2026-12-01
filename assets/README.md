# 图标资源

`assets/icon.svg` 是**唯一真源**（决策 D12）。仓库里其余所有图标产物都由它派生，不存在第二份手画图标。

## 1. 文件表

| 文件 | 类型 | 用途 |
| --- | --- | --- |
| `icon.svg` | 矢量，128×128 | 真源。商店页、README 展示、任何需要缩放的场合 |
| `icon-128.png` | 位图 | `package.json` 的 `icon` 字段（市场要求 ≥ 128×128） |
| `icon-256.png` | 位图 | 文档与宣传素材 |
| `icon-512.png` | 位图 | 宣传素材 |
| `icon-activity.svg` | 矢量，24×24 单色 | 活动栏 / 视图容器图标（`viewsContainers.<id>.icon`） |

PNG **全部是生成物**，可以随时删除重建。不要手工编辑 PNG，也不要在 PNG 上加文字或边框。

## 2. 生成

```bash
sh scripts/render-icons.sh           # 生成 icon-128/256/512.png
sh scripts/render-icons.sh --check   # 只检测渲染器，不写文件
```

脚本按优先级挑渲染器：`rsvg-convert` → `cairosvg` → ImageMagick → 无头 Chromium 系浏览器。任一可用即可。

- 有 `rsvg-convert` 时优先用它，圆角边缘最干净；无头浏览器的抗锯齿会在透明边界留一圈极淡的暗边，128px 下不可见。
- 脚本会校验产物非空，渲染失败直接非零退出，不会静默产出坏文件。

## 3. VS Code 平台规范（硬约束）

图标不是"画好看就行"，它要过宿主的两套机制。

### 3.1 扩展图标（市场 / 详情页）

| 约束 | 要求 |
| --- | --- |
| 格式 | **PNG**（SVG 不被市场接受） |
| 尺寸 | ≥ 128×128；`package.json` 的 `icon` 指向 `assets/icon-128.png`，宣传用 256/512 |
| 形状 | 正方形画布；圆角由图形自身表达，**不要**留透明圆角遮罩（不同宿主裁切方式不同） |
| 背景 | 必须有实底（我们的渐变底板），不能是纯透明线稿——市场页在旁边白底上会看不见 |
| 安全区 | 图形距画布四边 ≥ 8%（128 画布即 ≥ 10px），避免被圆形/圆角裁切吃掉 |
| 文字 | 禁止。128px 下多字母文字不可读，且本地化会失效 |
| 对比 | 在 `#ffffff` 与 `#1e1e1e` 上都必须清晰；不得依赖"只适合深色"的配色 |

### 3.2 活动栏 / 视图容器图标

| 约束 | 要求 |
| --- | --- |
| 格式 | SVG（`viewsContainers` 只吃 SVG） |
| 尺寸 | `viewBox="0 0 24 24"`，`width`/`height` = 24；VS Code 不会替你补 padding |
| 颜色 | **纯单色 `#000000`**。该 SVG 被当作 **mask** 使用，只有 alpha 生效，颜色由主题前景色替换 |
| 禁止项 | 渐变、半透明（会变成半透明遮罩）、多色、内外描边组合、文字、背景底板、圆角边框 |
| 禁止 `currentColor` | 它是按图片加载的，没有 CSS 继承上下文，`currentColor` 会退化成黑色或透明 |
| 安全区 | 四周 ≥ 2px；描边端点用 `stroke-linecap="round"` 避免像素级虚边 |
| 简化 | 24px 下细节会糊，允许与主图标不同构（当前版本去掉桥拱，只留 π） |

### 3.3 其它图标场景

| 场景 | 用什么 |
| --- | --- |
| 状态栏 | 优先用内置 codicon（`$(hubot)`），不新增自绘图 |
| 命令面板 / 菜单 | 同上，codicon |
| 树视图 / 列表项 | codicon 或 16×16 单色 SVG，规则同 §3.2 |
| webview 内 | 用 `--vscode-icon-foreground` 继承颜色，不引入第二套图标字体 |

### 3.4 校验方式

1. 把 `icon-activity.svg` 分别放在 `#f8f8f8` 与 `#252526` 背景上，用 `filter: invert(1)` 模拟深色 mask 后的效果，24px 与 48px 各看一次。
2. 把 `icon-128.png` 缩到 32px，仍要能认出"π"。
3. 打印 `viewBox` 与尺寸，确认没有多余的外边距或裁切。
4. 用 `git diff` 确认 SVG 里除 `#000000` 外没有其他颜色值：

```bash
grep -oE "#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)" assets/icon-activity.svg | sort -u
```

## 4. 设计说明

- **图形语言**：桥拱（Bridge）+ π（Pi）。π 的横梁同时是桥面，两根立柱是桥墩——一个图形同时说清“pi”和“bridge”。
- **配色**：`#6F5BF7` → `#0A84FF` 135° 渐变，与 VS Code 强调色同族；白色前景保证在深浅两侧背景上都有足够对比。
- **安全区**：图形距画布边缘至少 20px（128 画布），缩到 32px 时仍可辨认。
- **不加文字**：图标内不出现 "Pi Bridge" 字样，字号在 24px 下必然糊成一团。
- **单色版限制**：`icon-activity.svg` 只用 `#000000` + 描边，不含渐变、半透明蒙层或多色元素——VS Code 会按主题前景色重新着色，任何颜色语义都会失效。同时不得使用 `currentColor`（见 §3.2）。
- **为什么 24px 版去掉桥拱**：24px 下拱与梁只隔 2px，会糊成一个实心块。主图标保留拱来表达 "Bridge"，小尺寸只保留最好认的 π。

## 5. 修改流程

1. 改 `assets/icon.svg`（真源）。
2. 若图形结构有变化，同步手工调整 `assets/icon-activity.svg`（它是刻意简化的版本，不是等比缩小）。
3. 跑 `sh scripts/render-icons.sh` 重新生成 PNG。
4. 在浅色 `#ffffff`、深色 `#1e1e1e`、以及 24px 尺寸下各看一眼。
5. 提交时同时包含：`icon.svg`、`icon-activity.svg`、重新生成的 PNG。只提交 SVG 会让市场图标停留在旧版。

## 6. 校验清单

- [ ] `icon.svg`、`icon-activity.svg` 都是合法 XML，`viewBox` 分别是 `0 0 128 128` 与 `0 0 24 24`
- [ ] `icon-128.png` / `icon-256.png` / `icon-512.png` 的像素尺寸与文件名一致
- [ ] PNG 带 alpha 通道（RGBA），四角透明
- [ ] `icon-activity.svg` 中只出现 `#000000`，无渐变、无 `opacity`、无 `currentColor`、无背景底板
- [ ] `icon-activity.svg` 的 `viewBox` 是 `0 0 24 24`，图形四周 ≥ 2px 安全区
- [ ] `icon.svg`（128 画布）图形距四边 ≥ 10px，无文字
- [ ] `package.json` 的 `icon` 指向 `assets/icon-128.png`，`viewsContainers.<container>.icon` 指向 `assets/icon-activity.svg`
- [ ] 24px 下能认出“π”，128px 下能认出“拱”

## 7. 市场截图（`screenshots/`）

README 里的三张图由原型派生，不是手截：

```bash
sh scripts/render-screenshots.sh        # 需要 macOS 的 qlmanage + sips
```

- 中间 SVG 由 `docs/prototypes/generate.py --panels <tmp>` 生成（正方形画布 + 面板居中），
  脚本按几何 1:1 裁出面板后写入 `assets/screenshots/*.png`
- 产物随 README 一起提交；`.vscodeignore` 已排除，不进 vsix（市场页是从仓库读图，不是从包内）
- 改了原型（位置/文案）要重跑一次，避免 README 里的图与实现脱节
