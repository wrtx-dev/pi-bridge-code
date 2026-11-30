# 图标资源

`assets/icon.svg` 是**唯一真源**（决策 D12）。仓库里其余所有图标产物都由它派生，不存在第二份手画图标。

## 1. 文件表

| 文件 | 类型 | 用途 |
| --- | --- | --- |
| `icon.svg` | 矢量，128×128 | 真源。商店页、README 展示、任何需要缩放的场合 |
| `icon-128.png` | 位图 | `package.json` 的 `icon` 字段（市场要求 ≥ 128×128） |
| `icon-256.png` | 位图 | 文档与宣传素材 |
| `icon-512.png` | 位图 | 宣传素材 |
| `icon-activity.svg` | 矢量，24×24 单色 | 活动栏 / 视图容器图标（`viewsContainers.icon`） |

PNG **全部是生成物**，可以随时删除重建。不要手工编辑 PNG，也不要在 PNG 上加文字或边框。

## 2. 生成

```bash
sh scripts/render-icons.sh           # 生成 icon-128/256/512.png
sh scripts/render-icons.sh --check   # 只检测渲染器，不写文件
```

脚本按优先级挑渲染器：`rsvg-convert` → `cairosvg` → ImageMagick → 无头 Chromium 系浏览器。任一可用即可。

- 有 `rsvg-convert` 时优先用它，圆角边缘最干净；无头浏览器的抗锯齿会在透明边界留一圈极淡的暗边，128px 下不可见。
- 脚本会校验产物非空，渲染失败直接非零退出，不会静默产出坏文件。

## 3. 设计说明

- **图形语言**：桥拱（Bridge）+ π（Pi）。π 的横梁同时是桥面，两根立柱是桥墩——一个图形同时说清“pi”和“bridge”。
- **配色**：`#6F5BF7` → `#0A84FF` 135° 渐变，与 VS Code 强调色同族；白色前景保证在深浅两侧背景上都有足够对比。
- **安全区**：图形距画布边缘至少 20px（128 画布），缩到 32px 时仍可辨认。
- **不加文字**：图标内不出现 "Pi Bridge" 字样，字号在 24px 下必然糊成一团。
- **单色版限制**：`icon-activity.svg` 只用 `#000000` + 描边，不含渐变、半透明蒙层或多色元素——VS Code 会按主题前景色重新着色，任何颜色语义都会失效。同时不得使用 `currentColor`：该文件是当作图片加载的，没有 CSS 继承上下文。

## 4. 修改流程

1. 改 `assets/icon.svg`（真源）。
2. 若图形结构有变化，同步手工调整 `assets/icon-activity.svg`（它是刻意简化的版本，不是等比缩小）。
3. 跑 `sh scripts/render-icons.sh` 重新生成 PNG。
4. 在浅色 `#ffffff`、深色 `#1e1e1e`、以及 24px 尺寸下各看一眼。
5. 提交时同时包含：`icon.svg`、`icon-activity.svg`、重新生成的 PNG。只提交 SVG 会让市场图标停留在旧版。

## 5. 校验清单

- [ ] `icon.svg`、`icon-activity.svg` 都是合法 XML，`viewBox` 分别是 `0 0 128 128` 与 `0 0 24 24`
- [ ] `icon-128.png` / `icon-256.png` / `icon-512.png` 的像素尺寸与文件名一致
- [ ] PNG 带 alpha 通道（RGBA），四角透明
- [ ] `icon-activity.svg` 中只出现 `#000000`，无渐变、无 `opacity`
- [ ] `package.json` 的 `icon` 指向 `assets/icon-128.png`，`viewsContainers.<container>.icon` 指向 `assets/icon-activity.svg`
- [ ] 24px 下能认出“π”，128px 下能认出“拱”
