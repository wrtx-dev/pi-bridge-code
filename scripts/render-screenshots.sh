#!/bin/sh
# 从原型派生市场页截图（PNG）。中间 SVG 不落仓库，产物在 assets/screenshots/。
# 依赖 macOS 的 qlmanage + sips；其它平台直接跳过（CI 不需要截图）。
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/assets/screenshots"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if ! command -v qlmanage >/dev/null 2>&1 || ! command -v sips >/dev/null 2>&1; then
  echo "qlmanage/sips 不可用（非 macOS）；跳过截图生成" >&2
  exit 0
fi

python3 "$root/docs/prototypes/generate.py" --panels "$tmp"
mkdir -p "$out"

# qlmanage 按宽度缩放并裁成正方形，所以中间 SVG 是正方形、面板居中。
# 之后按 JSON 里的几何把面板 1:1 裁出来（scale=2 → 2x 像素密度）。
python3 - "$tmp" "$out" <<'PY'
import glob, json, os, subprocess, sys

tmp, out = sys.argv[1], sys.argv[2]
for svg in sorted(glob.glob(os.path.join(tmp, "*.svg"))):
    slug = os.path.splitext(os.path.basename(svg))[0]
    meta = json.load(open(os.path.join(tmp, f"{slug}.json"), encoding="utf-8"))
    side = round(meta["side"] * meta["scale"])
    subprocess.run(["qlmanage", "-t", "-s", str(side), "-o", tmp, svg],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    png = os.path.join(tmp, f"{slug}.svg.png")
    target = os.path.join(out, f"{slug}.png")
    width = round(meta["frameW"] * meta["scale"])
    height = round(meta["frameH"] * meta["scale"])
    subprocess.run(
        ["sips", "-c", str(height), str(width),
         "--cropOffset", str(round(meta["y"] * meta["scale"])), str(round(meta["x"] * meta["scale"])),
         png, "--out", target],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    print(f"✓ assets/screenshots/{slug}.png  {width}x{height}")
PY
