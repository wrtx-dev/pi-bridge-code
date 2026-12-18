import { describe, expect, it } from "vitest";
import { GUARD_SETTING_KEYS, readGuardSettings } from "../src/extension/core/settings-values";
import { buildSettingsGroups, writableKeys, type ConfigReader, isUnregisteredSettingError } from "../src/extension/views/settings-schema";
import { renderSettingsPanelHtml } from "../src/extension/views/settings-panel-html";

/** 用一个内存 map 模拟 VS Code 配置。 */
function reader(values: Record<string, unknown> = {}): ConfigReader {
  return {
    get<T>(key: string, fallback: T): T {
      return (key in values ? (values[key] as T) : fallback) as T;
    },
  };
}

describe("guard 设置清单", () => {
  it("覆盖 readGuardSettings 的全部配置项与 language", () => {
    const guard = readGuardSettings({ get: <T>(_key: string, fallback: T) => fallback }, "/tmp/spool", "zh-CN");
    const keys = Object.keys(guard)
      .filter((key) => !["spoolDir", "timeoutMs", "maxBeforeBytes"].includes(key))
      .map((key) => (key === "locale" ? "language" : key));
    expect(new Set(keys)).toEqual(new Set(GUARD_SETTING_KEYS));
  });
});

describe("settings schema", () => {
  it("审批组只有三个模式项，且都是 C 层可写", () => {
    const groups = buildSettingsGroups(reader({ editApproval: "autoApprove" }), "zh-CN");
    const approval = groups[0];
    const fields = approval?.fields ?? [];
    const keys = fields.map((field) => field.key);
    expect(keys).toContain("editApproval");
    expect(keys).toContain("bashApproval");
    expect(keys).toContain("otherApproval");
    expect(keys).not.toContain("autoApproveWrite");
    expect(fields.find((field) => field.key === "editApproval")?.value).toBe("autoApprove");
    expect(writableKeys(groups).has("bashApproval")).toBe(true);
    // 实验性开关在交互组，默认关闭。
    const all = groups.flatMap((group) => group.fields);
    const goal = all.find((field) => field.key === "goalEnabled");
    expect(goal?.layer).toBe("L2");
    expect(goal?.value).toBe(false);
    expect(all.find((field) => field.key === "subagentEnabled")?.value).toBe(false);
    expect(all.find((field) => field.key === "subagentTimeoutMs")?.value).toBe(120000);
  });

  it("分组覆盖 C / L2 / L1 / L3，且读出当前值", () => {
    const groups = buildSettingsGroups(
      reader({ editApproval: "auto", showThinking: false, executablePath: "/opt/pi", enabledModels: ["a", "b"] }),
      "zh-CN",
      { steering: "all", followUp: "one-at-a-time" },
    );
    const all = groups.flatMap((group) => group.fields);

    expect(groups.map((group) => group.title)).toEqual([
      "审批与安全 (C)",
      "交互与上下文 (C)",
      "启动参数 (L2 · 需重启 pi)",
      "队列与自动化 (L1 · 即时生效)",
      "运行时 (L1 · 在输入区切换)",
      "pi settings.json (L3 · 只读)",
    ]);
    const modes = groups.find((group) => group.title.startsWith("队列与自动化"))?.fields ?? [];
    expect(modes.map((field) => field.key)).toEqual([
      "steeringMode",
      "followUpMode",
      "autoCompaction",
      "autoRetry",
    ]);
    expect(modes[0]?.value).toBe("all");
    expect(all.find((field) => field.key === "editApproval")?.value).toBe("auto");
    expect(all.find((field) => field.key === "showThinking")?.value).toBe(false);
    expect(all.find((field) => field.key === "executablePath")?.value).toBe("/opt/pi");
    expect(all.find((field) => field.key === "enabledModels")?.value).toEqual(["a", "b"]);
  });

  it("英文 locale 下分组与选项文案跟随切换", () => {
    const groups = buildSettingsGroups(reader(), "en");
    expect(groups[0]?.title).toBe("Approval & safety (C)");
    expect(groups[0]?.fields.find((field) => field.key === "editApproval")?.options?.[0]?.label).toContain(
      "review before write",
    );
  });

  it("只有 C / L2 可写，L1 与 L3 不允许面板写入", () => {
    const writable = writableKeys(buildSettingsGroups(reader(), "zh-CN"));
    expect(writable.has("editApproval")).toBe(true);
    expect(writable.has("executablePath")).toBe(true);
    expect(writable.has("l1Note")).toBe(false);
    expect(writable.has("steeringMode")).toBe(false);
    expect(writable.has("piSettings")).toBe(false);
  });
});

describe("renderSettingsPanelHtml", () => {
  const base = { nonce: "n", cspSource: "vscode-webview://x", locale: "zh-CN" as const };

  it("按类型渲染 checkbox / select / textarea，修改即生效（无逐项保存按钮）", () => {
    const html = renderSettingsPanelHtml({
      ...base,
      groups: [
        {
          title: "g",
          fields: [
            { key: "allowUnsafe", layer: "C", kind: "boolean", value: true },
            {
              key: "editApproval",
              layer: "C",
              kind: "enum",
              value: "preview",
              options: [
                { value: "preview", label: "preview" },
                { value: "auto", label: "auto" },
              ],
            },
            { key: "extraArgs", layer: "L2", kind: "stringArray", value: ["--no-mcp", "--quiet"] },
          ],
        },
      ],
    });

    expect(html).toContain('data-key="allowUnsafe"');
    expect(html).toContain("checked");
    expect(html).toContain('<option value="preview" selected>');
    expect(html).toContain("--no-mcp");
    expect(html).not.toContain("data-save=");
    expect(html).toContain('data-key="editApproval"');
    expect(html).toContain('addEventListener("change"');
    expect(html).toContain("Content-Security-Policy");
  });

  it("只读项不渲染控件，并给出跳转", () => {
    const html = renderSettingsPanelHtml({
      ...base,
      groups: [
        {
          title: "l3",
          fields: [
            { key: "piSettings", layer: "L3", kind: "string", value: "", readOnly: true, hint: "只读" },
          ],
        },
      ],
    });
    expect(html).not.toContain('data-key="piSettings"');
    expect(html).toContain("data-action=\"open-pi-settings\"");
  });

  it("转义字符串值", () => {
    const html = renderSettingsPanelHtml({
      ...base,
      groups: [
        {
          title: "g",
          fields: [{ key: "executablePath", layer: "L2", kind: "string", value: '"><script>alert(1)</script>' }],
        },
      ],
    });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;");
  });

  it("可写字段渲染 hint 并转义（T217）", () => {
    const html = renderSettingsPanelHtml({
      ...base,
      groups: [
        {
          title: "g",
          fields: [
            { key: "goalEnabled", layer: "L2", kind: "boolean", value: false, hint: "需重启 <pi>" },
            { key: "allowUnsafe", layer: "C", kind: "boolean", value: false },
          ],
        },
      ],
    });
    expect(html).toContain('class="fieldHint"');
    expect(html).toContain("需重启 &lt;pi&gt;");
    // 无 hint 的字段不产生空 hint 节点。
    expect((html.match(/<p class="fieldHint">需重启/g) ?? []).length).toBe(1);
    expect(html).not.toContain('<p class="fieldHint"></p>');
  });
});

describe("未注册配置的写入错误", () => {
  it("中英文两种提示都能识别", () => {
    expect(
      isUnregisteredSettingError("没有注册配置 piBridge.goalEnabled，因此无法写入 用户设置。"),
    ).toBe(true);
    expect(
      isUnregisteredSettingError(
        "Unable to write to User Settings because piBridge.goalEnabled is not a registered configuration.",
      ),
    ).toBe(true);
  });

  it("其它写入错误不当成注册表问题", () => {
    expect(isUnregisteredSettingError("EACCES: permission denied")).toBe(false);
    expect(isUnregisteredSettingError("")).toBe(false);
  });
});
