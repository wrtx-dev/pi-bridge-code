#!/usr/bin/env python3
"""
Pi Bridge — SVG 原型生成器

用法:
    python3 docs/prototypes/generate.py

产出 14 个文件（7 个界面 × 明暗两套）到本目录。
视觉以本脚本为唯一真源，不要手改 SVG。

标注编号画在画布左右留白处（引线指入画面），因此不会遮挡界面内容。
"""

from __future__ import annotations

import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))

SANS = "'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',system-ui,sans-serif"
MONO = "'SF Mono','Menlo','Consolas','Liberation Mono',monospace"

DARK = dict(
    page="#101010",
    frame="#252526",
    panel="#1e1e1e",
    surface="#2a2a2b",
    card="#2d2d30",
    border="#3c3c3c",
    hair="#333335",
    fg="#cccccc",
    fg_strong="#e8e8e8",
    muted="#9a9a9a",
    dim="#6f6f6f",
    accent="#0a84ff",
    accent_soft="#12324f",
    btn="#0078d4",
    btn_fg="#ffffff",
    btn2="#3a3d41",
    btn2_fg="#e0e0e0",
    add_bg="#16351f",
    add_fg="#7ee787",
    del_bg="#3a1b1b",
    del_fg="#ff9492",
    success="#89d185",
    warn="#d7ba7d",
    warn_soft="#3d3520",
    error="#f48771",
    code="#1b1b1b",
    chip="#37373d",
    shadow="rgba(0,0,0,0.55)",
    input="#1f1f1f",
)

LIGHT = dict(
    page="#dcdcdc",
    frame="#f8f8f8",
    panel="#ffffff",
    surface="#f3f3f3",
    card="#ffffff",
    border="#d8d8d8",
    hair="#e6e6e6",
    fg="#333333",
    fg_strong="#111111",
    muted="#616161",
    dim="#8a8a8a",
    accent="#005fb8",
    accent_soft="#dbeafe",
    btn="#005fb8",
    btn_fg="#ffffff",
    btn2="#e8e8e8",
    btn2_fg="#333333",
    add_bg="#e4f7e8",
    add_fg="#0a7a34",
    del_bg="#ffe9e7",
    del_fg="#b32222",
    success="#107c10",
    warn="#9d5d00",
    warn_soft="#fdf3d8",
    error="#c42b1c",
    code="#f4f4f4",
    chip="#e9e9e9",
    shadow="rgba(0,0,0,0.12)",
    input="#ffffff",
)


# ----------------------------------------------------------------------------- helpers
def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def cw_of(ch: str, size: float) -> float:
    return size * (1.0 if ord(ch) > 0x2E80 else 0.55)


def tw(s: str, size: float) -> float:
    return sum(cw_of(c, size) for c in s)


def wrap(s: str, maxw: float, size: float) -> list[str]:
    """优先按空格断行，长 token 再硬切。"""
    out: list[str] = []
    for para in [s]:
        cur = ""
        for tk in re.findall(r"[^\s]+|\s+", para):
            if tw(cur + tk, size) <= maxw or not cur.strip():
                cur += tk
            else:
                out.append(cur.rstrip())
                cur = tk.lstrip()
            while tw(cur, size) > maxw:
                acc = ""
                for ch in cur:
                    if acc and tw(acc + ch, size) > maxw:
                        break
                    acc += ch
                out.append(acc)
                cur = cur[len(acc):]
        if cur.strip():
            out.append(cur.rstrip())
    return out


def R(x, y, w, h, fill="none", stroke=None, rx=0, sw=1, opacity=None, dash=None):
    s = f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{sw}"'
    if dash:
        s += f' stroke-dasharray="{dash}"'
    if opacity is not None:
        s += f' opacity="{opacity}"'
    return s + "/>"


def T(x, y, s, size=12, fill="#ccc", anchor="start", weight="400",
      family=SANS, ls=None, opacity=None):
    a = f' text-anchor="{anchor}"' if anchor != "start" else ""
    extra = ""
    if ls:
        extra += f' letter-spacing="{ls}"'
    if opacity is not None:
        extra += f' opacity="{opacity}"'
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-family="{family}" font-size="{size}" '
            f'fill="{fill}" font-weight="{weight}"{a}{extra}>{esc(s)}</text>')


def M(x, y, s, size=11, fill="#ccc", anchor="start", weight="400", opacity=None):
    return T(x, y, s, size, fill, anchor, weight, MONO, opacity=opacity)


def L(x1, y1, x2, y2, stroke, sw=1, dash=None, opacity=None):
    s = f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"'
    if dash:
        s += f' stroke-dasharray="{dash}"'
    if opacity is not None:
        s += f' opacity="{opacity}"'
    return s + "/>"


def C(cx, cy, r, fill, stroke=None, sw=1):
    s = f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{fill}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{sw}"'
    return s + "/>"


def chip(x, y, label, p, *, h=20, size=11, fg=None, bg=None, stroke=None, pad=8,
         mono=False, weight="400"):
    w = tw(label, size) + pad * 2
    bg = bg if bg is not None else p["chip"]
    fg = fg if fg is not None else p["fg"]
    els = [R(x, y, w, h, bg, stroke, rx=h / 2)]
    fam = MONO if mono else SANS
    els.append(T(x + w / 2, y + h / 2 + size * 0.36, label, size, fg, "middle", weight, fam))
    return els, w


def toggle(x, y, on, p, w=34, h=16):
    bg = p["btn"] if on else p["chip"]
    knob_x = x + w - h / 2 - 2 if on else x + h / 2 + 2
    return [R(x, y, w, h, bg, None, rx=h / 2), C(knob_x, y + h / 2, h / 2 - 3, "#ffffff")]


def checkbox(x, y, checked, p, size=14):
    els = [R(x, y, size, size, p["btn"] if checked else "none", p["border"], rx=3)]
    if checked:
        els.append(f'<path d="M{x + 3} {y + 7.5} l3 3 l5.5 -6" fill="none" stroke="#fff" '
                   f'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>')
    return els


def btn(x, y, w, h, label, p, kind="primary", size=11, mono=False):
    if kind == "primary":
        bg, fg, stroke = p["btn"], p["btn_fg"], None
    elif kind == "secondary":
        bg, fg, stroke = p["btn2"], p["btn2_fg"], p["border"]
    else:
        bg, fg, stroke = "none", p["muted"], p["border"]
    fam = MONO if mono else SANS
    return [
        R(x, y, w, h, bg, stroke, rx=6),
        T(x + w / 2, y + h / 2 + size * 0.36, label, size, fg, "middle", "500", fam),
    ]


def pin(n, x, y, p, r=9.5):
    return [C(x, y, r, p["accent"], p["page"], 2.5),
            T(x, y + 3.6, str(n), 10.5, "#ffffff", "middle", "700")]


def titlebar(p, w):
    # VS Code 视图标题栏（chrome）：左侧零宽产品名，右侧 view/title 动作图标
    # 动作顺序与 package.json 的 view/title 一致：历史 / 新建 / 重启 / 系统提示词 / 设置
    return [R(0, 0, w, 36, p["frame"]), L(0, 36, w, 36, p["hair"]),
            C(14, 18, 4, p["accent"]),
            T(24, 22, "Pi Bridge", 11.5, p["fg"], weight="700", ls="0.4"),
            T(w - 114, 22, "≡", 13, p["muted"], "middle"),
            T(w - 90, 22, "＋", 14, p["muted"], "middle"),
            T(w - 66, 22, "⟳", 13, p["muted"], "middle"),
            T(w - 42, 22, "¶", 13, p["muted"], "middle"),
            T(w - 18, 22, "⚙", 12, p["muted"], "middle")]


# ----------------------------------------------------------------------------- composer（D21）
def composer_block(p, e, W, y_top, placeholder="问点什么…"):
    """Copilot 式单容器：pills + 文本域 + 工具条都在同一个圆角盒子里。"""
    e.append(L(0, y_top, W, y_top, p["hair"]))
    box_y = y_top + 8
    e.append(R(12, box_y, W - 24, 124, p["input"], p["border"], rx=10))

    # 左上角 + 添加文件，pill 紧随其后
    e.append(T(24, box_y + 21, "+", 14, p["muted"], "middle"))
    px = 42
    for label, w in [("@src/auth.test.ts", 132), ("⧉ 12–28", 70), ("🖼 shot.png", 92)]:
        e.append(R(px, box_y + 8, w, 18, p["chip"], None, rx=9))
        e.append(T(px + 8, box_y + 21, label, 9.2, p["fg"]))
        px += w + 6

    e.append(T(24, box_y + 52, placeholder, 12, p["dim"]))
    e.append(T(24, box_y + 70, "@ 文件   / 命令   ⇧⌘V 粘贴截图", 9.2, p["dim"]))

    # 左下角：模型（名称可更长）/ thinking；右下角发送
    mc, mw = chip(24, box_y + 93, "claude-sonnet-4.5 ▾", p, h=20, size=9.5, mono=True)
    e += mc
    tc, _ = chip(24 + mw + 5, box_y + 93, "thinking ▾", p, h=20, size=9.5)
    e += tc

    e.append(C(W - 36, box_y + 103, 13, p["accent"]))
    e.append(T(W - 36, box_y + 107, "➤", 10, "#ffffff", "middle", "700"))


# ----------------------------------------------------------------------------- screen 1
def screen_chat(p, dark):
    W, H = 400, 870
    e = [R(0, 0, W, H, p["frame"])]
    e += titlebar(p, W)

    # 目标横幅（/pi-goal）：状态条贴在标题栏下、消息流之上，不写进 transcript
    e.append(R(0, 44, W, 24, p["panel"]))
    e.append(R(0, 44, 2, 24, p["accent"]))
    e.append(T(16, 60, "目标", 9.6, p["fg"], weight="600"))
    e.append(T(48, 60, "让 auth 测试全绿", 10, p["fg_strong"]))
    e.append(T(196, 60, "进行中 · 2/50 轮", 9, p["dim"]))
    e.append(T(372, 60, "暂停 · 停止", 9, p["accent"], "end"))

    # 不再有会话名条：消息流从目标横幅下方开始（会话名在状态抽屉）
    e.append('<g transform="translate(0,-20)">')

    # user message
    e.append(T(16, 98, "你", 9.5, p["dim"]))
    e.append(R(16, 104, 300, 62, p["card"], p["border"], rx=8))
    e.append(T(28, 126, "auth.test.ts 登录用例挂了，帮我看下原因", 12, p["fg_strong"]))
    pc, pw = chip(28, 138, "@src/auth.test.ts", p, h=18, size=10, mono=True,
                  bg=p["accent_soft"], fg=p["accent"])
    e += pc
    pc2, _ = chip(28 + pw + 6, 138, "⧉ 选区 12–28", p, h=18, size=10)
    e += pc2

    # assistant text + read card
    e.append(T(16, 188, "先读测试和实现，再定位失败点。", 12, p["fg"]))
    e.append(R(16, 198, 368, 30, p["card"], p["border"], rx=6))
    e.append(T(28, 217, "▸", 10, p["dim"]))
    e.append(M(42, 217, "read", 10.5, p["accent"]))
    e.append(M(74, 217, "src/auth.test.ts", 10.5, p["fg"]))
    e.append(T(372, 217, "141 行", 9.5, p["dim"], "end"))

    # bash card
    e.append(R(16, 234, 368, 40, p["card"], p["border"], rx=6))
    e.append(M(28, 253, "bash", 10.5, p["accent"]))
    e.append(M(60, 253, "npm test -- auth", 10.5, p["fg"]))
    e.append(T(372, 253, "1.8s", 9.5, p["dim"], "end"))
    e.append(T(28, 267, "展开 5 行", 9.5, p["muted"]))

    # edit approval card
    e.append(R(16, 298, 368, 108, p["card"], p["warn"], rx=6, sw=1.2))
    e.append(M(28, 318, "edit", 10.5, p["accent"]))
    e.append(M(56, 318, "src/auth.ts", 10.5, p["fg"]))
    e.append(T(142, 318, "+3", 10, p["add_fg"]))
    e.append(T(168, 318, "−1", 10, p["del_fg"]))
    bc, _ = chip(372 - 56, 306, "待批准", p, h=17, size=9.5, bg=p["warn_soft"], fg=p["warn"], pad=7)
    e += bc
    e.append(R(24, 328, 352, 16, p["del_bg"], None, rx=3))
    e.append(M(30, 340, "- if (payload.exp === 0) return null;", 9.5, p["del_fg"]))
    e.append(R(24, 346, 352, 16, p["add_bg"], None, rx=3))
    e.append(M(30, 358, "+ if (payload.exp * 1000 < Date.now()) {", 9.5, p["add_fg"]))
    e += btn(24, 370, 78, 24, "Apply", p, "primary", 10.5)
    e += btn(108, 370, 78, 24, "Reject", p, "secondary", 10.5)
    e.append(T(196, 386, "审阅 diff ↗", 10, p["accent"]))

    # thinking strip
    e.append(T(16, 426, "▸", 9.5, p["dim"]))
    e.append(T(30, 426, "思考 · 已折叠 · 2.1k tokens", 10.5, p["muted"]))

    # assistant text + code
    e.append(T(16, 446, "decodeToken 没校验 exp，改成先比较再解析：", 12, p["fg"]))
    e.append(R(16, 452, 368, 40, p["code"], p["hair"], rx=6))
    e.append(M(28, 468, "if (payload.exp * 1000 < Date.now()) {", 9.5, p["fg"]))
    e.append(M(28, 481, "  throw new TokenExpiredError(); }", 9.5, p["fg"]))

    # completion popup
    e.append(R(19, 500, 368, 160, p["shadow"], None, rx=9))
    e.append(R(16, 496, 368, 160, p["panel"], p["border"], rx=8, sw=1.2))
    e.append(T(30, 518, "@ 文件", 11, p["accent"], weight="600"))
    e.append(T(86, 518, "/ 命令", 11, p["dim"]))
    e.append(L(30, 525, 100, 525, p["accent"], 2))
    e.append(T(370, 518, "Esc 关闭", 9.5, p["dim"], "end"))
    rows = [("src/auth.ts", "改"), ("src/auth.test.ts", "测"), ("src/decode.ts", "改")]
    for i, (name, tag) in enumerate(rows):
        y = 536 + i * 30
        if i == 1:
            e.append(R(24, y, 352, 28, p["accent_soft"], None, rx=5))
        e.append(T(36, y + 18, "◈", 9.5, p["accent"] if i == 1 else p["dim"]))
        e.append(M(52, y + 18, "@" + name, 10.5, p["fg_strong"] if i == 1 else p["fg"]))
        e.append(T(368, y + 18, tag, 9, p["dim"], "end"))
    e.append(L(30, 630, 370, 630, p["hair"]))
    e.append(T(30, 646, "Tab 补全 · ↑↓ 导航 · 只插入路径，内容由 pi 展开", 9, p["dim"]))

    e.append("</g>")

    # queue bar
    e.append(R(0, 650, W, 28, p["warn_soft"]))
    e.append(R(0, 650, 3, 28, p["warn"]))
    e.append(T(22, 668, "排队 1 · steer：顺便补一条过期用例", 10, p["warn"]))
    e.append(T(372, 668, "清空", 9.5, p["warn"], "end"))

    # 自动批复快捷开关（T26）：输入框上方一行，点一下只切对应档位
    e.append(R(0, 676, W, 22, p["panel"]))
    e.append(T(16, 692, "自动批复", 9.6, p["fg"], weight="600"))
    ax = 76
    for label, on in [("写入", True), ("shell", False), ("其它", False)]:
        w = tw(label, 9) + (28 if on else 14)
        e.append(R(ax, 681, w, 15, p["accent"] if on else "none",
                   None if on else p["border"], rx=7.5))
        e.append(T(ax + w / 2, 692, ("✓ " if on else "") + label, 9, p["btn_fg"] if on else p["dim"], "middle"))
        ax += w + 5

    # 提示行在输入框上方（D21）
    e.append(T(16, 708, "Enter 发送 · ⇧Enter 换行 · ↑ 历史 · Esc 停止", 9.3, p["dim"]))

    # composer（单容器，D21）
    composer_block(p, e, W, 714, "问点什么…")

    # 输入框下方状态行：上下文图标 + used/window、费用、token
    e.append(R(0, 848, W, 22, p["panel"]))
    e.append(C(24, 859, 5.5, "none", p["muted"], 2))
    e.append(f'<path d="M24 853.5 a5.5 5.5 0 0 1 0 11" fill="none" stroke="{p["accent"]}" '
             f'stroke-width="2" stroke-linecap="round"/>')
    e.append(T(36, 863, "205k/1M · $0.07 · 3.1k tok", 9.5, p["dim"]))
    e.append(T(372, 863, "详情", 9.3, p["accent"], "end"))

    pins = [(1, "l", 28), (9, "l", 56), (2, "l", 220), (3, "l", 308), (4, "l", 516),
            (5, "l", 667), (6, "l", 859), (7, "l", 754), (8, "l", 814)]
    legend = [
        (1, "VS Code 视图标题栏（chrome）：容器标题 Pi Bridge（与辅助栏 tab 共用）+ 动作图标；会话名在状态抽屉"),
        (2, "工具卡片：read 显示折叠摘要，bash 带输出与耗时，全部来自 tool_execution_* 事件"),
        (3, "写入审批卡：真实基线 diff 预览 + Apply / Reject，由 guard 阻塞式 tool_call 驱动"),
        (4, "@ / 补全弹层：只插入路径，文件内容交给 pi 展开"),
        (5, "队列条：steer / follow-up 分组显示，可单条清空"),
        (9, "目标横幅（/pi-goal，实验性开关默认关）：objective + 轮次（2/50）+ 暂停/清除；reason 在 tooltip"),
        (6, "输入框下方状态行：上下文图标 + used/window（如 205k/1M）、费用与 token，来自 get_session_stats"),
        (7, "上下文 pill：文件引用、编辑器选区、剪贴板截图"),
        (8, "动作行：模型与 thinking 下拉（唯一出现位置）、停止、发送"),
    ]
    return W, H, e, legend, pins, ("主聊天面板", "chat-main", "侧边栏 · WebviewView", dark)


# ----------------------------------------------------------------------------- screen 1.1（空态）
def screen_chat_empty(p, dark):
    W, H = 400, 856
    e = [R(0, 0, W, H, p["frame"])]
    e += titlebar(p, W)

    # header：未命名会话
    e.append(R(0, 36, W, 44, p["panel"]))
    e.append(T(16, 57, "未命名会话", 13, p["muted"], weight="600"))
    e.append(T(16, 72, "未开始 · 0 条消息", 9.5, p["dim"]))
    e.append(L(0, 80, W, 80, p["hair"]))

    # 空态：最近会话
    e.append(T(20, 112, "开始新对话", 16, p["fg_strong"], weight="700"))
    e.append(T(20, 132, "从当前目录的会话继续，或新建一个", 10.5, p["dim"]))
    e.append(R(16, 146, W - 32, 154, p["card"], p["border"], rx=8))
    e.append(T(28, 168, "最近会话 · 当前目录", 10, p["accent"], weight="600"))
    rows = [("登录测试修复", "sonnet-4.5 · 2 分钟前"),
            ("重构 RPC 帧解析", "gpt-5 · 昨天"),
            ("修 CI 超时", "sonnet-4.5 · 3 天前")]
    for i, (name, meta) in enumerate(rows):
        y = 182 + i * 36
        if i == 0:
            e.append(R(24, y, W - 48, 32, p["accent_soft"], None, rx=5))
        e.append(T(32, y + 12, name, 11.5, p["fg"]))
        e.append(T(32, y + 25, meta, 9, p["dim"]))
        e.append(T(W - 40, y + 19, "打开", 9.5, p["accent"], "end"))

    e += btn(16, 312, 154, 26, "＋ 新建会话", p, "primary", 11)
    e.append(T(184, 329, "或直接输入 / @", 10, p["dim"]))

    e.append("</g>")

    # 提示行 + 输入区与聊天界面同构
    e.append(T(16, 686, "Enter 发送 · ⇧Enter 换行 · ↑ 历史", 9.3, p["dim"]))
    composer_block(p, e, W, 700, "描述任务，或 @ 引用文件…")
    e.append(R(0, 834, W, 22, p["panel"]))
    e.append(C(24, 845, 5.5, "none", p["muted"], 2))
    e.append(T(36, 849, "—/1M · $0.00 · 0 tok", 9.5, p["dim"]))
    e.append(T(372, 849, "详情", 9.3, p["accent"], "end"))

    pins = [(1, "l", 60), (2, "l", 200), (3, "l", 324), (4, "l", 820)]
    legend = [
        (1, "VS Code 视图标题栏：容器标题 Pi Bridge（与辅助栏 tab 共用）+ 动作图标"),
        (2, "最近会话：按当前工作目录过滤（名称/模型/相对时间），点击直接切换"),
        (3, "「＋ 新建会话」；也可以直接在下方输入开始"),
        (4, "输入区单容器：📎 附件、@ 文件、/ 命令、模型/thinking、发送；下方是上下文图标 + used/window"),
    ]
    return W, H, e, legend, pins, ("新会话空态", "chat-empty", "侧边栏 · WebviewView", dark)


# ----------------------------------------------------------------------------- screen 2
def screen_diff(p, dark):
    W, H = 1040, 700
    e = [R(0, 0, W, H, p["frame"])]

    e.append(R(0, 0, W, 48, p["panel"]))
    e.append(T(20, 30, "变更审阅", 14, p["fg_strong"], weight="600"))
    bc, bw = chip(112, 14, "2 个待批准", p, h=20, size=10, bg=p["warn_soft"], fg=p["warn"], pad=9)
    e += bc
    e.append(T(112 + bw + 12, 29, "第 1 轮 · 3 个文件", 10, p["dim"]))
    e += btn(688, 10, 126, 28, "在编辑器打开", p, "ghost", 10.5)
    e += btn(822, 10, 96, 28, "全部驳回", p, "secondary", 10.5)
    e += btn(926, 10, 96, 28, "全部应用", p, "primary", 10.5)
    e.append(L(0, 48, W, 48, p["hair"]))

    # left rail
    e.append(R(0, 48, 248, H - 48, p["surface"]))
    e.append(L(248, 48, 248, H, p["hair"]))
    e.append(T(16, 72, "变更 · 3", 10.5, p["dim"], weight="600"))
    files = [
        ("src/auth.ts", "+3", "−1", "待批准", True),
        ("src/auth.test.ts", "+12", "−0", "待批准", False),
        ("src/session.ts", "+0", "−8", "已应用", False),
    ]
    for i, (name, a, d, st, sel) in enumerate(files):
        y = 84 + i * 62
        if sel:
            e.append(R(0, y, 248, 58, p["card"]))
            e.append(R(0, y, 3, 58, p["accent"]))
        e.append(M(16, y + 22, name, 11, p["fg_strong"] if sel else p["fg"]))
        e.append(T(16, y + 40, a, 10, p["add_fg"]))
        e.append(T(16 + tw(a, 10) + 6, y + 40, d, 10, p["del_fg"]))
        badge_bg = p["warn_soft"] if st == "待批准" else p["add_bg"]
        badge_fg = p["warn"] if st == "待批准" else p["success"]
        cb, _ = chip(232 - tw(st, 9) - 14, y + 30, st, p, h=16, size=9,
                     bg=badge_bg, fg=badge_fg, pad=6)
        e += cb

    e.append(L(16, 288, 232, 288, p["hair"]))
    e.append(T(16, 310, "撤销", 10.5, p["dim"], weight="600"))
    e += btn(16, 320, 104, 24, "git restore", p, "secondary", 10, mono=True)
    e.append(T(16, 360, "仅 git 仓库可用", 9.5, p["dim"]))
    e.append(T(16, 392, "已批准 1 · 已拒绝 0", 9.5, p["muted"]))
    e.append(T(16, 408, "基线：HEAD + 工作区", 9.5, p["dim"]))

    # tabs
    e.append(R(248, 48, W - 248, 36, p["panel"]))
    e.append(T(270, 71, "src/auth.ts（提案）", 11, p["fg_strong"], weight="500"))
    e.append(L(248, 79, 430, 79, p["accent"], 2))
    e.append(T(452, 71, "src/auth.test.ts", 11, p["muted"]))
    e += btn(920, 55, 34, 22, "并排", p, "secondary", 9)
    e += btn(958, 55, 34, 22, "统一", p, "ghost", 9)

    # diff toolbar
    e.append(R(248, 84, W - 248, 32, p["frame"]))
    e.append(T(270, 105, "◀ 1 / 3 ▶", 10, p["dim"]))
    e.append(T(348, 105, "pi 提议：先比较 exp 再解析 payload", 10.5, p["muted"]))
    e.append(T(1020, 105, "忽略空白：开", 9.5, p["dim"], "end"))
    e.append(L(248, 116, W, 116, p["hair"]))

    # column headers
    e.append(R(248, 116, 396, 22, p["panel"]))
    e.append(R(644, 116, 396, 22, p["panel"]))
    e.append(T(258, 131, "原文件（工作区）", 9.5, p["dim"]))
    e.append(T(654, 131, "提案（guard 计算）", 9.5, p["dim"]))
    e.append(L(642, 116, 642, 470, p["hair"]))

    rows = [
        (18, 'export function decodeToken(raw: string) {', "ctx",
         18, 'export function decodeToken(raw: string) {', "ctx"),
        (19, '  const [h, p] = raw.split(".");', "ctx",
         19, '  const [h, p] = raw.split(".");', "ctx"),
        (20, "  if (!p) return null;", "ctx", 20, "  if (!p) return null;", "ctx"),
        (21, "  const payload = JSON.parse(", "ctx", 21, "  const payload = JSON.parse(", "ctx"),
        (22, '    Buffer.from(p, "base64").toString()', "ctx",
         22, '    Buffer.from(p, "base64").toString()', "ctx"),
        (23, "  );", "ctx", 23, "  );", "ctx"),
        (24, "  if (payload.exp === 0) return null;", "del", None, "", "none"),
        (None, "", "none", 24, "  if (payload.exp * 1000 < Date.now()) {", "add"),
        (None, "", "none", 25, "    throw new TokenExpiredError();", "add"),
        (None, "", "none", 26, "  }", "add"),
        (25, "  return payload;", "ctx", 27, "  return payload;", "ctx"),
        (26, "}", "ctx", 28, "}", "ctx"),
    ]
    for i, (ln_o, t_o, k_o, ln_n, t_n, k_n) in enumerate(rows):
        y = 138 + i * 26
        if k_o == "del":
            e.append(R(248, y, 394, 24, p["del_bg"]))
        if k_n == "add":
            e.append(R(644, y, 396, 24, p["add_bg"]))
        if ln_o:
            e.append(T(282, y + 16, str(ln_o), 9.5, p["dim"], "end"))
        if ln_n:
            e.append(T(678, y + 16, str(ln_n), 9.5, p["dim"], "end"))
        if t_o:
            col = p["del_fg"] if k_o == "del" else p["fg"]
            e.append(M(292, y + 16, ("- " + t_o) if k_o == "del" else "  " + t_o, 10, col))
        if t_n:
            col = p["add_fg"] if k_n == "add" else p["fg"]
            e.append(M(688, y + 16, ("+ " + t_n) if k_n == "add" else "  " + t_n, 10, col))

    # inline comment thread
    e.append(L(644, 440, 812, 452, p["accent"], 1, dash="3 3"))
    e.append(C(812, 452, 3.5, p["accent"]))
    e.append(R(824, 430, 196, 92, p["card"], p["accent"], rx=8, sw=1.2))
    e.append(C(840, 448, 8, p["accent_soft"]))
    e.append(T(840, 451.5, "你", 8.5, p["accent"], "middle", "600"))
    e.append(T(856, 452, "为什么用 0 判断？", 10.5, p["fg_strong"]))
    e.append(T(856, 470, "exp 缺失与 exp=0 语义不同，", 9.5, p["muted"]))
    e.append(T(856, 485, "这里会误判为已过期。", 9.5, p["muted"]))
    e.append(T(856, 510, "回复给 pi（作为驳回原因）", 9, p["accent"]))

    # applied summary
    e.append(T(264, 552, "已应用 · 1 个文件", 10, p["dim"], weight="600"))
    e.append(R(264, 560, 744, 26, p["card"], p["hair"], rx=5))
    e.append(M(276, 577, "src/session.ts", 10, p["fg"]))
    e.append(T(384, 577, "+0", 9.5, p["add_fg"]))
    e.append(T(406, 577, "−8", 9.5, p["del_fg"]))
    e.append(T(1000, 577, "可 git restore 撤销", 9, p["dim"], "end"))
    e.append(T(264, 602, "本轮共 3 个文件：2 个待批准、1 个已应用；批准结果会作为 tool result 回给模型。", 9.5, p["dim"]))

    # footer
    e.append(R(0, 612, W, H - 612, p["panel"]))
    e.append(L(0, 612, W, 612, p["hair"]))
    e += checkbox(264, 634, True, p)
    e.append(T(286, 646, "记住对该文件的批准（本会话）", 10, p["muted"]))
    e.append(T(264, 676, "⌘↵ 应用此文件 · ⌘⌫ 驳回 · 未响应时 guard 会阻塞等待", 9.5, p["dim"]))
    e += btn(744, 630, 108, 30, "驳回并说明", p, "secondary", 10.5)
    e += btn(860, 630, 156, 30, "应用此文件", p, "primary", 10.5)

    pins = [(1, "r", 26), (2, "l", 112), (3, "l", 300), (4, "r", 476),
            (5, "r", 646), (6, "l", 70), (7, "l", 334), (8, "l", 573)]
    legend = [
        (1, "变更总览与批量动作：全部应用 / 全部驳回 / 在编辑器打开"),
        (2, "文件栏：路径、增删行数、状态徽标；选中项带左侧强调条"),
        (3, "并排 diff：基线来自 guard 在工具执行前读取的真实文件内容"),
        (4, "行内讨论：回复会作为 block 的 reason 传回模型"),
        (5, "单文件审批与快捷键；未响应时 guard 本地超时后阻塞并提示"),
        (6, "标签页对应待审文件，也可切到已应用文件只读查看"),
        (7, "git 撤销入口：仅 git 仓库可用，非 git 时禁用并说明原因"),
        (8, "已应用项保留在列表，便于本轮结束时统一回滚"),
    ]
    return W, H, e, legend, pins, ("Diff 审批视图", "diff-review", "编辑器区 · WebviewPanel", dark)


# ----------------------------------------------------------------------------- screen 3
def screen_history(p, dark):
    W, H = 900, 620
    e = [R(0, 0, W, H, p["frame"])]

    e.append(R(0, 0, W, 48, p["panel"]))
    e.append(T(20, 30, "会话", 14, p["fg_strong"], weight="600"))
    e.append(R(74, 12, 320, 26, p["input"], p["border"], rx=6))
    e.append(T(88, 29, "搜索会话名 / 模型…", 10.5, p["dim"]))
    e += btn(W - 124, 11, 104, 28, "＋ 新建会话", p, "primary", 10.5)
    e.append(L(0, 48, W, 48, p["hair"]))

    # list
    e.append(R(0, 48, 340, H - 48, p["surface"]))
    e.append(L(340, 48, 340, H, p["hair"]))
    e.append(T(16, 72, "最近会话 · 4", 10.5, p["dim"], weight="600"))
    sess = [
        ("登录测试修复", "sonnet-4.5 · 2 分钟前", "12 条 · 105k", "活跃", True),
        ("重构 session 模块", "opus-4 · 1 小时前", "34 条 · 402k", "后台", False),
        ("排查 CI 失败", "sonnet-4.5 · 昨天", "21 条 · 88k", "", False),
        ("初始化项目结构", "haiku-4 · 3 天前", "6 条 · 12k", "", False),
    ]
    for i, (name, meta, stat, badge, sel) in enumerate(sess):
        y = 84 + i * 66
        if sel:
            e.append(R(0, y, 340, 60, p["card"]))
            e.append(R(0, y, 3, 60, p["accent"]))
        e.append(T(16, y + 22, name, 11.5, p["fg_strong"] if sel else p["fg"], weight="500"))
        e.append(T(16, y + 40, meta, 9.5, p["dim"]))
        e.append(T(16, y + 54, stat, 9, p["dim"]))
        if badge:
            bg = p["accent_soft"] if badge == "活跃" else p["warn_soft"]
            fg = p["accent"] if badge == "活跃" else p["warn"]
            cb, _ = chip(324 - tw(badge, 9) - 12, y + 12, badge, p, h=16, size=9,
                         bg=bg, fg=fg, pad=6)
            e += cb

    e.append(L(16, 372, 324, 372, p["hair"]))
    e.append(T(16, 394, "维护", 10.5, p["dim"], weight="600"))
    e += btn(16, 404, 100, 24, "导出 HTML", p, "secondary", 10)
    e += btn(124, 404, 100, 24, "清理旧会话", p, "ghost", 10)
    e.append(T(16, 448, "进程：活跃 1 · 后台 1 · 上限 2", 9.5, p["muted"]))
    e.append(T(16, 464, "空闲 10 分钟后按 LRU 回收", 9, p["dim"]))

    # tree
    e.append(R(340, 48, W - 340, H - 48, p["panel"]))
    e.append(T(364, 74, "分支树", 12, p["fg_strong"], weight="600"))
    e.append(T(364, 92, "get_tree · 当前叶 def456 · 8 个 entry", 9.5, p["dim"]))

    e.append(L(384, 112, 384, 400, p["hair"], 1))
    nodes = [
        (140, "初始化仓库与依赖", "haiku-4 · 6 条", "done"),
        (200, "修复登录失败用例", "sonnet-4.5 · 3 条", "done"),
        (260, "校验 exp 并补过期用例", "sonnet-4.5 · 进行中", "cur"),
    ]
    for y, label, sub, kind in nodes:
        if kind == "cur":
            e.append(C(384, y, 6, p["accent"]))
            e.append(C(384, y, 11, "none", p["accent"], 1.5))
        else:
            e.append(C(384, y, 5, p["frame"], p["muted"], 2))
        e.append(T(404, y + 4, label, 11, p["fg_strong"] if kind == "cur" else p["fg"]))
        e.append(T(404, y + 20, sub, 9.5, p["dim"]))
    e.append(M(404, 300, "entry c21a · 当前叶", 9, p["dim"]))
    e += btn(560, 246, 100, 24, "Clone 当前", p, "secondary", 10)
    e += btn(668, 246, 76, 24, "重命名", p, "ghost", 10)

    # abandoned branch
    e.append(L(404, 200, 444, 200, p["hair"], 1, dash="3 3"))
    e.append(L(444, 200, 444, 400, p["hair"], 1, dash="4 4"))
    e.append(C(444, 340, 4.5, p["frame"], p["dim"], 1.5))
    e.append(C(444, 396, 4.5, p["frame"], p["dim"], 1.5))
    e.append(T(460, 344, "改测试而不是改实现", 10.5, p["dim"]))
    e.append(T(460, 360, "已放弃分支 · 2 条", 9, p["dim"]))
    e.append(T(460, 400, "重跑仍失败", 10.5, p["dim"]))
    e += btn(600, 326, 100, 22, "从此处分叉", p, "ghost", 9.5)

    # stats card
    e.append(R(364, 424, 512, 96, p["card"], p["border"], rx=8))
    e.append(T(380, 448, "当前会话", 10, p["dim"], weight="600"))
    e.append(T(380, 470, "105k tokens", 12, p["fg_strong"], weight="600"))
    e.append(T(486, 470, "$0.45", 12, p["fg_strong"], weight="600"))
    e.append(T(556, 470, "12 条消息 · 3 个工具", 10, p["muted"]))
    e.append(R(380, 484, 300, 6, p["chip"], None, rx=3))
    e.append(R(380, 484, 96, 6, p["accent"], None, rx=3))
    e.append(T(694, 490, "context 32% · 60k / 200k", 9.5, p["muted"]))
    e.append(T(380, 510, "压缩阈值：剩余 16k 时自动压缩", 9, p["dim"]))

    e += btn(364, 540, 110, 28, "压缩上下文", p, "secondary", 10.5)
    e += btn(482, 540, 110, 28, "继续此会话", p, "primary", 10.5)
    e.append(T(604, 559, "切换会话 = 重建 pi 进程 + --session", 9, p["dim"]))

    pins = [(1, "r", 26), (2, "l", 200), (3, "l", 260), (4, "r", 337),
            (5, "l", 416), (6, "l", 484), (7, "l", 456)]
    legend = [
        (1, "搜索与新建：会话列表来自 pi 的 session 目录"),
        (2, "会话列表：名称、模型、时间、条数与 token，活跃 / 后台徽标"),
        (3, "分支树：来自 get_tree，当前叶高亮并显示 entry 短 id"),
        (4, "放弃的分支以虚线暗色呈现，可从此处再次分叉"),
        (5, "维护动作：export_html 导出、清理旧会话"),
        (6, "统计与上下文占用条，数据来自 get_session_stats"),
        (7, "进程上限与 LRU 回收策略的可视说明（设置面板可调）"),
    ]
    return W, H, e, legend, pins, ("历史与会话树", "history-fork", "编辑器区 · WebviewPanel", dark)


# ----------------------------------------------------------------------------- screen 4
def screen_settings(p, dark):
    W, H = 620, 980
    e = [R(0, 0, W, H, p["frame"])]

    e.append(R(0, 0, W, 48, p["panel"]))
    e.append(T(20, 30, "Pi Bridge 设置", 14, p["fg_strong"], weight="600"))
    e.append(T(584, 29, "打开 settings.json ↗", 10, p["accent"], "end"))
    e.append(L(0, 48, W, 48, p["hair"]))

    sections = [
        ("运行", [
            ("可执行文件", ("text", "/Users/x/.pi/agent/bin/pi", "已探测"), 2),
            ("附加参数", ("text", "—", None), 2),
            ("agent 目录", ("text", "默认 · ~/.pi/agent", None), 2),
            ("会话持久化", ("toggle", True), 2),
        ]),
        ("模型", [
            ("默认模型", ("select", "claude-sonnet-4.5"), 2),
            ("推理等级", ("select", "medium"), 1),
            ("模型范围", ("chips", ["sonnet-4.5", "opus-4", "+2"]), 2),
        ]),
        ("交互", [
            ("发送快捷键", ("select", "Enter"), 4),
            ("运行中默认", ("select", "steer（引导）"), 4),
            ("steering 模式", ("select", "one-at-a-time"), 1),
            ("follow-up 模式", ("select", "one-at-a-time"), 1),
            ("语言", ("select", "自动（跟随 VS Code）"), 4),
        ]),
        ("工具与审批", [
            ("自动批复", ("checks", ["写入", "shell"]), 4),
            ("写入审批", ("select", "预览 + 批准"), 4),
            ("shell 审批", ("select", "拦截高危命令"), 4),
            ("保护路径", ("text", ".git/**  node_modules/**  .env*  +2", None), 4),
            ("允许不安全操作", ("toggle", False), 4),
        ]),
        ("会话与上下文", [
            ("会话目录", ("text", "默认 · pi 的 sessionDir", None), 2),
            ("自动压缩", ("toggle", True), 1),
            ("自动重试", ("toggle", True), 1),
            ("保留 token", ("text", "20000 · 只读", None), 3),
        ]),
        ("资源", [
            ("已加载命令", ("text", "6 prompt · 4 skill · 2 extension", None), 3),
            ("skill 命令", ("toggle", True), 3),
        ]),
    ]

    TAG = {1: ("L1", p["accent"], p["accent_soft"]), 2: ("L2", p["warn"], p["warn_soft"]),
           3: ("L3", p["dim"], p["chip"]), 4: ("C", p["success"], p["add_bg"])}
    RX = 596
    y = 62
    for sec, rows in sections:
        y += 12
        e.append(T(24, y + 12, sec, 10.5, p["muted"], weight="700", ls="0.4"))
        e.append(L(24, y + 20, RX, y + 20, p["hair"]))
        y += 34
        for label, ctrl, layer in rows:
            kind = ctrl[0]
            warn = label == "允许不安全操作" and not ctrl[1]
            e.append(T(24, y + 16, label, 11, p["error"] if warn else p["fg"]))
            if kind == "select":
                val = ctrl[1]
                w = max(110, tw(val, 10.5) + 34)
                e.append(R(RX - w, y + 3, w, 20, p["input"], p["border"], rx=5))
                e.append(T(RX - w + 9, y + 17, val, 10.5, p["fg_strong"]))
                e.append(T(RX - 11, y + 17, "▾", 9, p["dim"], "end"))
            elif kind == "text":
                val, tag = ctrl[1], ctrl[2]
                e.append(T(RX, y + 17, val, 10.5, p["muted"], "end"))
                if tag:
                    cb, cbw = chip(RX - tw(val, 10.5) - tw(tag, 8.5) - 20, y + 4, tag, p,
                                   h=16, size=8.5, bg=p["add_bg"], fg=p["success"], pad=5)
                    e += cb
            elif kind == "toggle":
                e += toggle(RX - 34, y + 4, ctrl[1], p)
            elif kind == "checks":
                names = ctrl[1]
                widths = [14 + 5 + tw(n, 9.5) + 13 for n in names]
                cx = RX - sum(widths) + 13
                for name, wdt in zip(names, widths):
                    e += checkbox(cx, y + 6, name in ("read", "bash", "edit", "write"), p)
                    e.append(T(cx + 19, y + 17, name, 9.5, p["muted"]))
                    cx += wdt
            elif kind == "chips":
                cx = RX
                for name in reversed(ctrl[1]):
                    w = tw(name, 9) + 14
                    cx -= w + 4
                    e.append(R(cx, y + 5, w, 18, p["chip"], None, rx=9))
                    e.append(T(cx + w / 2, y + 18, name, 9, p["fg"], "middle"))
            tag, fg, bg = TAG[layer]
            e.append(R(144, y + 5, 22, 16, bg, None, rx=4))
            e.append(T(155, y + 17, tag, 8, fg, "middle", "700"))
            e.append(L(24, y + 24, RX, y + 24, p["hair"]))
            y += 24

    # footer
    e.append(R(0, 904, W, H - 904, p["surface"]))
    e.append(L(0, 904, W, 904, p["hair"]))
    e.append(T(24, 928, "5 项实时生效（L1） · 7 项客户端即时（C） · 8 项需重启 pi（L2） · 3 项只读（L3）", 9.5, p["muted"]))
    e.append(T(24, 946, "L2/L3 的最终归属是 pi 的 settings.json，点击右上角跳转", 9, p["dim"]))
    e += btn(470, 918, 126, 28, "重启 pi 生效", p, "primary", 10.5)

    pins = [(1, "r", 28), (2, "l", 285), (3, "r", 261), (4, "l", 569), (5, "l", 641),
            (6, "r", 783), (7, "l", 928)]
    legend = [
        (1, "搜索与「打开 settings.json」：L3 项的最终归属地"),
        (2, "L1 标记：切换即刻生效，走 RPC 命令（模型 / thinking / 队列模式 / 压缩 / 重试）"),
        (3, "L2 标记：作为启动参数传给 pi，改动后提示重启，绝不静默重启"),
        (4, "C 标记：客户端即时生效，与 pi 无关（快捷键、审批策略、保护路径）"),
        (5, "危险开关：allowUnsafe 默认关闭；打开需二次确认，且红线常驻"),
        (6, "L3 只读项：只展示当前值并提供跳转，不接管写入"),
        (7, "底部口径：L1 实时 / C 客户端 / L2 需重启 / L3 只读，四类分开交代"),
    ]
    return W, H, e, legend, pins, ("设置面板", "settings", "编辑器区 · WebviewPanel", dark)



# ----------------------------------------------------------------------------- screen 5
def screen_extension_ui(p, dark):
    """扩展交互层：内联卡 / 抽屉 / 面板入口 + 状态 chips + widget 行 + toast。"""
    W, H = 440, 930
    e = [R(0, 0, W, H, p["frame"])]
    e += titlebar(p, W)

    # ---- header：会话 + 模型/thinking + 状态 chips
    e.append(R(0, 36, W, 66, p["panel"]))
    e.append(T(16, 55, "登录测试修复", 12.5, p["fg_strong"], weight="600"))

    e.append(C(20, 76, 3.5, p["success"]))
    e.append(T(29, 80, "运行中", 9.5, p["success"]))
    sx = 74
    for label, fg, bg in [("ctx 32%", p["muted"], p["chip"]),
                          ("$0.07", p["muted"], p["chip"]),
                          ("待批准 1", p["warn"], p["warn_soft"]),
                          ("待处理 2", p["accent"], p["accent_soft"])]:
        cb, w = chip(sx, 68, label, p, h=17, size=9, fg=fg, bg=bg, pad=6)
        e += cb
        sx += w + 5
    e.append(L(0, 102, W, 102, p["hair"]))

    # ---- 消息
    e.append(T(16, 120, "你", 9.5, p["dim"]))
    e.append(R(16, 126, 300, 50, p["card"], p["border"], rx=8))
    e.append(T(28, 148, "跑一下 review-kit 的检查", 12, p["fg_strong"]))
    pc, _ = chip(28, 154, "@.reviewrc", p, h=16, size=9, mono=True,
                 bg=p["accent_soft"], fg=p["accent"])
    e += pc

    e.append(T(16, 186, "已启动检查，扩展在等你的选择。", 12, p["fg"]))
    e.append(R(16, 196, 408, 30, p["card"], p["border"], rx=6))
    e.append(M(28, 215, "bash", 10.5, p["accent"]))
    e.append(M(60, 215, "npm run review", 10.5, p["fg"]))
    e.append(T(412, 215, "0.9s", 9.5, p["dim"], "end"))

    # ---- 内联卡：多选（checkbox）+ 长内容折叠提示
    e.append(R(16, 238, 408, 168, p["card"], p["accent"], rx=8, sw=1.2))
    e.append(C(32, 258, 8, p["accent_soft"]))
    e.append(T(32, 261, "扩", 8.5, p["accent"], "middle", "600"))
    e.append(T(46, 262, "哪些平台需要发布？", 10.5, p["fg_strong"], weight="600"))
    e.append(T(412, 262, "还有 1 个", 9, p["dim"], "end"))
    e.append(T(46, 277, "展开完整内容 ›（仅长标题）", 8.5, p["dim"]))

    multi = [("macOS", "桌面端", True), ("Windows", "桌面端", True), ("Linux", "服务器", False)]
    for i, (label, desc, on) in enumerate(multi):
        y = 288 + i * 24
        e += checkbox(40, y + 4, on, p)
        e.append(M(64, y + 12, label, 10, p["fg_strong"] if on else p["fg"]))
        e.append(T(150, y + 12, desc, 9.5, p["dim"]))
    e.append(L(32, 358, 408, 358, p["hair"]))
    e.append(T(46, 376, "自定义答案（可选）", 9.5, p["dim"]))
    e += btn(46, 382, 52, 18, "取消", p, "secondary", 9)
    e += btn(360, 382, 52, 18, "提交", p, "primary", 9)
    e.append(T(104, 394, "勾选所有适用项；Esc 取消", 9, p["dim"], "start"))

    e.append('<g transform="translate(0,110)">')

    # ---- toast：notify
    e.append(R(224, 324, 200, 46, p["panel"], p["warn"], rx=8, sw=1))
    e.append(C(240, 340, 5, p["warn"]))
    e.append(T(252, 334, "review-kit · 警告", 9.5, p["warn"], weight="600"))
    e.append(T(252, 350, "3 个文件超出体积阈值", 9.5, p["muted"]))
    e.append(T(406, 350, "忽略", 9, p["dim"], "end"))

    # ---- 抽屉：长列表 select
    e.append(R(8, 430, W - 16, 280, p["panel"], p["border"], rx=12))
    e.append(R(W / 2 - 16, 438, 32, 3.5, p["border"], None, rx=2))
    e.append(T(24, 470, "选择报告格式", 12.5, p["fg_strong"], weight="600"))
    e.append(T(24, 486, "来自 review-kit · 抽屉形态（长列表）", 9.5, p["dim"]))
    e += btn(W - 96, 458, 72, 18, "↗ 面板", p, "ghost", 8.5)
    cb, _ = chip(W - 78, 480, "还有 1 个", p, h=16, size=8.5, bg=p["chip"], fg=p["muted"], pad=6)
    e += cb
    e.append(L(24, 496, W - 24, 496, p["hair"]))

    opts = [("markdown", "单文件，适合贴到 PR 描述"),
            ("html", "带高亮的独立页面，可分享"),
            ("json", "给下游工具消费"),
            ("sarif", "接入代码扫描平台"),
            ("plain", "纯文本，最快")]
    for i, (name, desc) in enumerate(opts):
        y = 504 + i * 34
        if i == 1:
            e.append(R(16, y, W - 32, 32, p["accent_soft"], None, rx=6))
        e.append(C(34, y + 16, 6, p["frame"], p["accent"] if i == 1 else p["border"], 2))
        if i == 1:
            e.append(C(34, y + 16, 2.6, p["accent"]))
        e.append(M(50, y + 20, name, 10.5, p["fg_strong"] if i == 1 else p["fg"]))
        e.append(T(140, y + 20, desc, 9.5, p["dim"]))
    # 滚动条
    e.append(R(W - 20, 510, 2, 96, p["border"], None, rx=1))
    e.append(R(W - 20, 510, 2, 52, p["muted"], None, rx=1))

    e.append(L(24, 684, W - 24, 684, p["hair"]))
    e += btn(24, 690, 62, 20, "取消", p, "secondary", 9.5)
    e.append(T(96, 704, "Esc 取消 · ↑↓ 选择 · 可拖拽调整高度", 9, p["dim"]))
    e += btn(352, 690, 64, 20, "确认", p, "primary", 9.5)

    # ---- widget 行（setWidget）
    e.append(R(0, 716, W, 40, p["surface"]))
    e.append(R(0, 716, 3, 40, p["accent"]))
    e.append(T(16, 731, "review-kit · 正在索引 128/530 文件", 9.5, p["accent"]))
    e.append(R(16, 736, 300, 3, p["chip"], None, rx=1.5))
    e.append(R(16, 736, 72, 3, p["accent"], None, rx=1.5))
    e.append(T(16, 751, "pi-bridge · 1 个待处理请求", 9.5, p["dim"]))
    e.append(T(412, 751, "setWidget ×2", 8.5, p["dim"], "end"))
    e.append(L(0, 756, W, 756, p["hair"]))

    # ---- composer（禁用态：抽屉打开时不抢输入）
    e.append(R(12, 766, W - 24, 40, p["input"], p["border"], rx=7))
    e.append(T(24, 790, "抽屉打开时输入区禁用发送…", 10, p["dim"]))
    e += btn(344, 776, 40, 20, "…", p, "secondary", 9.5)
    e += btn(388, 776, 40, 20, "➤", p, "ghost", 10)

    e.append("</g>")

    pins = [(1, "l", 78), (2, "l", 276), (3, "l", 610), (4, "r", 598),
            (5, "r", 456), (6, "l", 850), (7, "r", 578), (8, "l", 896)]
    legend = [
        (1, "头部状态 chips：运行态、上下文占用、费用、待批准与待处理计数（模型/thinking 在输入区动作行，D20）"),
        (2, "内联卡：位于消息流下方固定槽位（常驻可见，不随消息流滚动）；多选降级用 checkbox 行（勾选后拼回 \"1,3\"），confirm/input/短 select 共用；标题超 3 行或 160 字符折叠为「展开完整内容」，卡体最高 55vh 内部滚动"),
        (3, "抽屉：长列表 select，可拖拽高度（默认 45%），底部固定取消与确认；头部限高可滚且长标题同样折叠，选项区独立滚动"),
        (4, "待处理计数：同一 FIFO 队列里其余的请求数，卡片与抽屉都要显示"),
        (5, "toast：notify 的浮层，warning/error 不自动消失，同文 10 秒内去重"),
        (6, "widget 行：setWidget 的纯文本区，多个 key 纵向叠加，可带进度条"),
        (7, "编辑器面板：editor / diff / 设置 / 历史都进编辑器区，不挤占侧边栏"),
        (8, "抽屉打开时输入区置灰但保留内容，避免切走上下文"),
    ]
    return W, H, e, legend, pins, ("扩展交互层", "extension-ui", "侧边栏 · WebviewView", dark)


# ----------------------------------------------------------------------------- compose
# ----------------------------------------------------------------------------- screen 7（系统提示词面板 D31）
def screen_system_prompt(p, dark):
    """编辑器区只读面板：当前会话的系统提示词 + 分段导航 + 复制/刷新。"""
    W, H = 760, 720
    e = [R(0, 0, W, H, p["frame"])]

    # 标题栏（WebviewPanel tab + 动作）
    e.append(R(0, 0, W, 48, p["panel"]))
    e.append(T(20, 30, "Pi Bridge · 系统提示词", 14, p["fg_strong"], weight="600"))
    e.append(T(W - 212, 29, "复制全文", 10, p["accent"], "end"))
    e.append(T(W - 128, 29, "复制 JSON", 10, p["accent"], "end"))
    e.append(T(W - 44, 29, "刷新", 10, p["accent"], "end"))
    e.append(L(0, 48, W, 48, p["hair"]))

    # 元信息行
    e.append(T(20, 74, "登录测试修复 · claude-sonnet-4.5 · 12 条消息", 10, p["muted"]))
    e += chip(20, 84, "只读 · 当前会话上下文", p, h=17, size=9, fg=p["muted"], bg=p["chip"], pad=7)[0]
    e.append(L(0, 112, W, 112, p["hair"]))

    # 左侧分段导航
    e.append(R(0, 112, 180, H - 112, p["surface"]))
    e.append(L(180, 112, 180, H, p["hair"]))
    e.append(T(16, 134, "分段", 10, p["dim"], weight="600"))
    secs = [("preamble", "角色", True), ("tools", "工具", False), ("rules", "规则", False),
            ("docs", "文档", False), ("project_context", "项目上下文", False),
            ("skills", "技能", False), ("cwd", "工作目录", False)]
    for i, (slug, label, sel) in enumerate(secs):
        y = 146 + i * 26
        if sel:
            e.append(R(8, y - 10, 164, 22, p["card"], None, rx=5))
            e.append(R(8, y - 10, 2.5, 22, p["accent"]))
        e.append(T(20, y + 4, label, 10.5, p["fg_strong"] if sel else p["fg"]))
        e.append(T(168, y + 4, slug, 8.5, p["dim"], "end", family=MONO))

    # 右侧正文（等宽、只读）
    x = 204
    lines = [
        ("preamble", "You are a coding assistant running inside pi, a coding agent harness."),
        ("", "Help users inspect files, run commands, and modify code."),
        ("", ""),
        ("tools", "<tools>"),
        ("", "- read: Read file contents"),
        ("", "- bash: Execute bash commands"),
        ("", "- edit: Make precise file edits"),
        ("", "- write: Create or overwrite files"),
        ("", "<tools>"),
        ("", ""),
        ("rules", "<rules>"),
        ("", "- Read files before guessing about compile errors."),
        ("", "- Keep the user's edits: never revert unrelated changes."),
        ("", ""),
        ("docs", "<docs>"),
        ("", "Project documentation index …"),
    ]
    y = 140
    for tag, text in lines:
        if tag:
            e += chip(x, y - 11, tag, p, h=15, size=8.5, fg=p["accent"], bg=p["accent_soft"], pad=5, mono=True)[0]
        e.append(T(x, y + 9, text, 10, p["fg"] if text else p["dim"], family=MONO))
        y += 18
    e.append(T(x, y + 6, "⋮  686 行（工作区 AGENTS.md 全文 98k 字符，已折叠）", 9.5, p["dim"], family=MONO))

    # 底部口径
    e.append(R(0, H - 34, W, 34, p["surface"]))
    e.append(L(0, H - 34, W, H - 34, p["hair"]))
    e.append(T(20, H - 13, "只读：不写回 pi；复制走剪贴板；刷新重新拉当前上下文", 9.5, p["muted"]))

    pins = [(1, "r", 30), (2, "r", 74), (3, "l", 168), (4, "l", 300), (5, "l", 653)]
    legend = [
        (1, "标题动作：复制全文 / 复制 JSON（replay 结果）/ 刷新——全在宿主侧执行，不引入新协议"),
        (2, "元信息：会话名、模型、消息数，并标明“只读 · 当前会话上下文”（replay 自 get_messages）"),
        (3, "分段导航：按 replay 后的插入序（content 在前，然后 preamble / tools / rules / docs / project_context / skills / cwd …）"),
        (4, "正文只读等宽：按 pi 的语义 replay 所有 system 消息；超长段仅在展示上折叠并标注，复制仍是全文"),
        (5, "底部口径：只读、不写回、不注入对话"),
    ]
    return W, H, e, legend, pins, ("系统提示词面板", "system-prompt", "编辑器区 · WebviewPanel", dark)


def compose(screen, p, dark: bool) -> str:
    fw, fh, els, legend, pins, (title, slug, kind, _) = screen(p, dark)
    theme = "深色 · Default Dark Modern" if dark else "浅色 · Default Light Modern"

    LW = 296
    LX = fw + 84
    top = 52
    line_h = 15

    # 先排版图例，得到高度
    rows = []
    y = top + 122
    for n, text in legend:
        chunks = wrap(text, LW - 24, 10.5)
        for i, ln in enumerate(chunks):
            rows.append((n if i == 0 else None, y, ln))
            y += line_h
        y += 10
    rows_end = y

    CW = LX + LW + 4
    CH = max(fh + 44, rows_end - top) + 52
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{CW}" height="{CH}" '
         f'viewBox="0 0 {CW} {CH}" font-family="{SANS}">']
    o.append(R(0, 0, CW, CH, p["page"]))

    # 画框
    o.append(R(26, 26, fw, fh, p["shadow"], None, rx=10, opacity=0.45))
    o.append(R(20, 20, fw, fh, p["frame"], p["border"], rx=10, sw=1))
    o.append('<g transform="translate(20,20)">')
    o += els
    o.append("</g>")

    # 标注引线 + 编号（画在留白处，最后绘制以免被画框遮住）
    for n, side, yy in pins:
        ay = 20 + yy
        if side == "l":
            o.append(L(19, ay, 31, ay, p["accent"], 1.2))
            o += pin(n, 10, ay, p)
        else:
            o.append(L(20 + fw - 4, ay, 20 + fw + 5, ay, p["accent"], 1.2))
            o += pin(n, 20 + fw + 13, ay, p)

    # 图例栏
    o.append(T(LX, top + 8, title, 17, p["fg"], weight="700"))
    o.append(T(LX, top + 30, kind, 10.5, p["muted"], family=MONO))
    o.append(T(LX, top + 50, theme, 10.5, p["muted"]))
    c, _ = chip(LX, top + 62, "pi 1.7.0 · --mode rpc", p, h=19, size=9, mono=True, pad=7)
    o += c
    o.append(L(LX, top + 90, LX + LW, top + 90, p["border"]))
    o.append(T(LX, top + 108, "标注", 10, p["dim"], weight="700", ls="1.5"))
    for n, ry, ln in rows:
        if n is not None:
            o += pin(n, LX + 8, ry - 4, p)
        o.append(T(LX + 24, ry, ln, 10.5, p["fg"] if n is not None else p["muted"]))
    o.append(L(LX, CH - 38, LX + LW, CH - 38, p["border"]))
    o.append(T(LX, CH - 22, f"{slug}.{'dark' if dark else 'light'}.svg", 9.5, p["dim"], family=MONO))
    o.append(T(LX + LW, CH - 22, "prototypes/generate.py", 9.5, p["dim"], "end", family=MONO))
    o.append("</svg>")
    return "\n".join(o)


def main():
    screens = [(screen_chat, "chat-main"), (screen_chat_empty, "chat-empty"),
               (screen_extension_ui, "extension-ui"),
               (screen_diff, "diff-review"), (screen_history, "history-fork"),
               (screen_settings, "settings"), (screen_system_prompt, "system-prompt")]
    written = []
    for s, slug in screens:
        for dark in (True, False):
            p = DARK if dark else LIGHT
            svg = compose(s, p, dark)
            name = f"{slug}.{'dark' if dark else 'light'}.svg"
            with open(os.path.join(HERE, name), "w", encoding="utf-8") as f:
                f.write(svg)
            written.append(name)
    print("written:", *written, sep="\n  ")


if __name__ == "__main__":
    main()
