import { describe, expect, it } from "vitest";
import { computeDiff } from "../src/extension/core/diff";
import { escapeHtml, renderDiffPanelHtml } from "../src/extension/views/diff-panel-html";

const base = {
  nonce: "n0nce",
  cspSource: "vscode-webview://test",
  locale: "zh-CN" as const,
  toolName: "edit",
  command: null,
  dialogId: "tc-1",
};

describe("renderDiffPanelHtml", () => {
  it("渲染文件 rail、hunk 与增删行，并带上 CSP", () => {
    const files = [
      {
        path: "src/a.ts",
        hunks: computeDiff("line1\nline2\n", "line1\nline2-fixed\n").hunks,
      },
    ];
    const html = renderDiffPanelHtml({ ...base, files });

    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("nonce=\"n0nce\"");
    expect(html).toContain("src/a.ts");
    expect(html).toContain("class=\"line add\"");
    expect(html).toContain("class=\"line del\"");
    expect(html).toContain("class=\"splitRow\"");
    expect(html).toContain("id=\"view-toggle\"");
    expect(html).toContain("写入审批");
    expect(html).toContain("id=\"apply\"");
    expect(html).toContain("id=\"reject\"");
    expect(html).toContain("id=\"apply-all\"");
  });

  it("转义文件路径与命令，防注入", () => {
    const html = renderDiffPanelHtml({
      ...base,
      command: "echo <script>alert(1)</script>",
      files: [{ path: "src/<img onerror=x>.ts", hunks: [] }],
    });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<img onerror");
    expect(html).toContain("&lt;script&gt;");
    expect(escapeHtml("<&>\"'")).toBe("&lt;&amp;&gt;&quot;&#39;");
  });

  it("过大 / 无变化 / 截断都有明确占位", () => {
    const html = renderDiffPanelHtml({
      ...base,
      files: [
        { path: "big.ts", hunks: [], tooLarge: true },
        { path: "same.ts", hunks: [] },
        { path: "huge.ts", hunks: [], truncated: true },
      ],
    });
    expect(html).toContain("文件过大，未计算行级 diff");
    expect(html).toContain("没有行级变化");
    expect(html).toContain("文件过大，未计算 diff");
  });

  it("bash 提案展示命令", () => {
    const html = renderDiffPanelHtml({ ...base, toolName: "bash", command: "rm -rf /tmp/x", files: [] });
    expect(html).toContain("rm -rf /tmp/x");
  });
});

describe("只读快照（F01）", () => {
  it("没有 Apply / Reject / 评论，只有关闭", () => {
    const files = [{ path: "src/a.ts", hunks: computeDiff("a\n", "b\n").hunks }];
    const html = renderDiffPanelHtml({ ...base, files, readOnly: true });
    expect(html).not.toContain('id="apply"');
    expect(html).not.toContain('id="reject"');
    expect(html).not.toContain('id="apply-all"');
    expect(html).not.toContain('id="comment"');
    expect(html).toContain('id="close"');
    expect(html).toContain("只读快照");
  });

  it("待决审批仍然有完整动作行", () => {
    const files = [{ path: "src/a.ts", hunks: computeDiff("a\n", "b\n").hunks }];
    const html = renderDiffPanelHtml({ ...base, files });
    expect(html).toContain('id="apply"');
    expect(html).toContain('id="reject"');
    expect(html).not.toContain('id="close"');
  });
});
