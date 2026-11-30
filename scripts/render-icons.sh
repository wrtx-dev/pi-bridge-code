#!/bin/sh
# 从 assets/icon.svg（唯一真源）派生出所有位图图标。
#
# 用法：
#   sh scripts/render-icons.sh          # 生成到 assets/
#   sh scripts/render-icons.sh --check  # 只检查渲染器是否存在，不写文件
#
# 渲染器按优先级自动挑选，任一可用即可：rsvg-convert → cairosvg → ImageMagick → 无头 Chrome。
# 产物全部可删可重建，请不要手工编辑 PNG。

set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SRC="$ROOT/assets/icon.svg"
OUT="$ROOT/assets"
SIZES="128 256 512"

[ -f "$SRC" ] || { echo "missing source: assets/icon.svg" >&2; exit 1; }

# 输出一个可执行命令；浏览器返回绝对路径，其余返回命令名
detect() {
  for c in rsvg-convert cairosvg magick convert; do
    command -v "$c" >/dev/null 2>&1 && { echo "$c"; return; }
  done
  if python3 -c 'import cairosvg' >/dev/null 2>&1; then
    echo "cairosvg(py)"
    return
  fi
  for b in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
  do
    [ -x "$b" ] && { echo "$b"; return; }
  done
  for c in google-chrome chromium chromium-browser microsoft-edge; do
    command -v "$c" >/dev/null 2>&1 && { echo "$c"; return; }
  done
  echo ""
}

RENDERER=$(detect)

if [ "${1:-}" = "--check" ]; then
  if [ -n "$RENDERER" ]; then
    echo "renderer: $RENDERER"
    exit 0
  fi
  echo "no renderer found (install librsvg / imagemagick / python3-cairosvg / a chromium browser)" >&2
  exit 1
fi

[ -n "$RENDERER" ] || { echo "no renderer found; run with --check for details" >&2; exit 1; }
echo "renderer: $RENDERER"

for size in $SIZES; do
  dest="$OUT/icon-$size.png"
  case "$RENDERER" in
    rsvg-convert)
      rsvg-convert -w "$size" -h "$size" "$SRC" -o "$dest" ;;
    cairosvg)
      cairosvg -W "$size" -H "$size" "$SRC" -o "$dest" ;;
    "cairosvg(py)")
      python3 - "$SRC" "$dest" "$size" <<'PY'
import sys, cairosvg
src, dest, size = sys.argv[1], sys.argv[2], int(sys.argv[3])
cairosvg.svg2png(url=src, write_to=dest, output_width=size, output_height=size)
PY
      ;;
    magick|convert)
      "$RENDERER" -background none -resize "${size}x${size}" "$SRC" "$dest" ;;
    *)
      # 无头浏览器：图标固有尺寸是 128px，用 device-scale-factor 放大到目标像素
      dsf=$(awk -v s="$size" 'BEGIN{printf "%.4f", s/128}')
      "$RENDERER" --headless --disable-gpu --hide-scrollbars \
        --default-background-color=00000000 --force-device-scale-factor="$dsf" \
        --window-size=128,128 --screenshot="$dest" "file://$SRC" >/dev/null 2>&1 || true ;;
  esac
  [ -s "$dest" ] || { echo "render failed: assets/icon-$size.png" >&2; exit 1; }
  echo "  wrote assets/icon-$size.png (${size}px)"
done

# 单色活动栏图标不做栅格化：VS Code 直接读 SVG 并按主题着色
[ -s "$OUT/icon-activity.svg" ] || { echo "missing assets/icon-activity.svg" >&2; exit 1; }

echo "done. 产物清单："
echo "  assets/icon.svg            矢量真源（商店 / 文档展示）"
echo "  assets/icon-128.png        package.json 的 icon 字段（市场要求 ≥128）"
echo "  assets/icon-256.png        文档与宣传素材"
echo "  assets/icon-512.png        宣传素材"
echo "  assets/icon-activity.svg   活动栏 / 视图容器（24×24 单色）"
