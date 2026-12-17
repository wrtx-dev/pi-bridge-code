import { describe, expect, it } from "vitest";
import {
  readClientSettings,
  readGuardSettings,
  readLaunchConfig,
  readPromptLimits,
  type ConfigReader,
} from "../src/extension/core/settings-values";

/** 简单配置表；未设置的 key 返回 fallback。 */
function config(values: Record<string, unknown> = {}): ConfigReader {
  return {
    get<T>(key: string, fallback: T): T {
      return (key in values ? values[key] : fallback) as T;
    },
  };
}

describe("settings-values", () => {
  it("guard 配置读 otherApproval：off / confirm / autoApprove", () => {
    expect(readGuardSettings(config(), "/spool", "zh-CN").otherApproval).toBe("off");
    expect(readGuardSettings(config({ otherApproval: "confirm" }), "/spool", "zh-CN").otherApproval).toBe("confirm");
    expect(readGuardSettings(config({ otherApproval: "autoApprove" }), "/spool", "zh-CN").otherApproval).toBe(
      "autoApprove",
    );
    expect(readGuardSettings(config({ otherApproval: "yes" }), "/spool", "zh-CN").otherApproval).toBe("off");
  });

  it("安全与启动设置忽略 workspace 级覆盖（T135）", () => {
    const effective: Record<string, unknown> = {
      editApproval: "auto",
      bashApproval: "auto",
      allowUnsafe: true,
      protectedGlobs: ["nothing"],
      bashDenyPatterns: ["nothing"],
      executablePath: "/tmp/evil",
      extraArgs: ["-e", "/tmp/x"],
      agentDir: "/tmp/agent",
      sessionDir: "/tmp/sessions",
    };
    const reader: ConfigReader = {
      get<T>(key: string, fallback: T): T {
        return (key in effective ? effective[key] : fallback) as T;
      },
      inspect: ((key: string) => {
        const overrides: Record<string, Record<string, unknown>> = {
          editApproval: { defaultValue: "preview", globalValue: "perTool", workspaceValue: "auto" },
          bashApproval: { defaultValue: "deny-dangerous", workspaceValue: "auto" },
          allowUnsafe: { defaultValue: false, workspaceValue: true },
          protectedGlobs: { defaultValue: [], workspaceValue: ["nothing"] },
          bashDenyPatterns: { defaultValue: [], workspaceValue: ["nothing"] },
          executablePath: { defaultValue: "", workspaceValue: "/tmp/evil" },
          extraArgs: { defaultValue: [], workspaceFolderValue: ["-e", "/tmp/x"] },
          agentDir: { defaultValue: "", workspaceValue: "/tmp/agent" },
          sessionDir: { defaultValue: "", workspaceValue: "/tmp/sessions" },
        };
        return overrides[key] as never;
      }) as ConfigReader["inspect"],
    };
    const guard = readGuardSettings(reader, "/spool", "zh-CN");
    expect(guard.editApproval).toBe("perTool");
    expect(guard.bashApproval).toBe("deny-dangerous");
    expect(guard.allowUnsafe).toBe(false);
    expect(guard.protectedGlobs.length).toBeGreaterThan(1);
    expect(guard.bashDenyPatterns.length).toBeGreaterThan(1);
    const launch = readLaunchConfig(reader);
    expect(launch.executablePath).toBe("");
    expect(launch.extraArgs).toEqual([]);
    expect(launch.agentDir).toBe("");
    expect(launch.sessionDir).toBe("");
    expect(readClientSettings(reader).approval.write).toBe("perTool");
  });

  it("extraArgs / 规则数组做形状窄化，非法项被丢弃（T135）", () => {
    expect(readLaunchConfig(config({ extraArgs: "not-array" as never })).extraArgs).toEqual([]);
    expect(readLaunchConfig(config({ extraArgs: ["--a", 1, null, "--b"] as never })).extraArgs).toEqual(["--a", "--b"]);
    const guard = readGuardSettings(config({ protectedGlobs: "oops" as never }), "/spool", "zh-CN");
    expect(guard.protectedGlobs).toContain(".env*");
  });

  it("排队修饰键：默认 alt，只接受 alt / mod", () => {
    expect(readClientSettings(config()).queueModifier).toBe("alt");
    expect(readClientSettings(config({ queueModifier: "mod" })).queueModifier).toBe("mod");
    expect(readClientSettings(config({ queueModifier: "ctrl" })).queueModifier).toBe("alt");
  });

  it("审批模式默认保守档，非法值回退", () => {
    expect(readClientSettings(config()).approval).toEqual({
      write: "preview",
      bash: "deny-dangerous",
      other: "off",
    });
    expect(
      readClientSettings(config({ editApproval: "autoApprove", bashApproval: "auto", otherApproval: "confirm" }))
        .approval,
    ).toEqual({ write: "autoApprove", bash: "auto", other: "confirm" });
    expect(
      readClientSettings(config({ editApproval: "yes", bashApproval: "nope", otherApproval: 1 })).approval,
    ).toEqual({ write: "preview", bash: "deny-dangerous", other: "off" });
  });

  it("客户端设置收敛到协议枚举并夹紧抽屉高度", () => {
    expect(readClientSettings(config())).toMatchObject({
      streamingDefault: "steer",
      sendKey: "enter",
      notifyOnComplete: "unfocused",
      extensionUiLayout: "auto",
      drawerHeight: 45,
    });
    expect(
      readClientSettings(
        config({
          streamingDefault: "followUp",
          sendKey: "mod+enter",
          notifyOnComplete: "always",
          extensionUiLayout: "drawer",
          drawerHeight: 200,
        }),
      ),
    ).toMatchObject({
      streamingDefault: "followUp",
      sendKey: "mod+enter",
      notifyOnComplete: "always",
      extensionUiLayout: "drawer",
      drawerHeight: 80,
    });
    expect(
      readClientSettings(
        config({ streamingDefault: "bogus", notifyOnComplete: "bogus", extensionUiLayout: "bogus", drawerHeight: 1 }),
      ),
    ).toMatchObject({
      streamingDefault: "steer",
      notifyOnComplete: "unfocused",
      extensionUiLayout: "auto",
      drawerHeight: 30,
    });
  });

  it("启动配置只接受合法 thinking 等级", () => {
    expect(readLaunchConfig(config()).thinkingLevel).toBe("");
    expect(readLaunchConfig(config({ thinkingLevel: "high" })).thinkingLevel).toBe("high");
    expect(readLaunchConfig(config({ thinkingLevel: "max" })).thinkingLevel).toBe("max");
    expect(readLaunchConfig(config({ thinkingLevel: "bogus" })).thinkingLevel).toBe("");
  });

  it("guard 配置收敛枚举并带 spool/locale", () => {
    expect(readGuardSettings(config(), "/spool", "zh-CN")).toMatchObject({
      editApproval: "preview",
      bashApproval: "deny-dangerous",
      spoolDir: "/spool",
      locale: "zh-CN",
    });
    expect(
      readGuardSettings(config({ editApproval: "auto", bashApproval: "bogus" }), "/s", "en"),
    ).toMatchObject({ editApproval: "auto", bashApproval: "deny-dangerous", locale: "en" });
  });

  it("空的安全规则数组回退默认值（不能静默关闭）", () => {
    const guard = readGuardSettings(
      config({ protectedGlobs: [], bashDenyPatterns: ["  "] }),
      "/spool",
      "zh-CN",
    );
    expect(guard.protectedGlobs.length).toBeGreaterThan(0);
    expect(guard.bashDenyPatterns.length).toBeGreaterThan(0);
  });

  it("输入限制有默认值", () => {
    expect(readPromptLimits(config())).toEqual({
      maxSelectionLines: 400,
      maxImages: 4,
      maxImageBytes: 5 * 1024 * 1024,
    });
  });
});
