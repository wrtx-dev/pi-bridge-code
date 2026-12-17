import { describe, expect, it } from "vitest";
import { ownBundleName, SHIM_BUNDLES, toolOwnerState, toolOwnedByOtherExtension } from "../src/shared/tool-owner";

describe("toolOwnedByOtherExtension（T142）", () => {
  it("没有工具 / 名字未出现时不算被占用", () => {
    expect(toolOwnedByOtherExtension(undefined, "pi_subagent", "pi-bridge-agent.js")).toBe(false);
    expect(toolOwnedByOtherExtension([], "pi_subagent", "pi-bridge-agent.js")).toBe(false);
    expect(
      toolOwnedByOtherExtension(
        [{ name: "other", sourceInfo: { path: "/x/other.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(false);
  });

  it("来源是自己的 bundle 不算被占用（含 Windows 分隔符）", () => {
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "/ext/dist/pi-bridge-agent.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(false);
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "C:\\ext\\dist\\pi-bridge-agent.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(false);
  });

  it("别的 bundle（含相似后缀）算被占用", () => {
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "/ext/my-pi-bridge-agent.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(true);
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "/ext/pi-subagents.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(true);
  });

  it("拿不到来源路径时默认按已占用处理；已注册过时可视为自己；带路径条目仍按 basename 判", () => {
    expect(toolOwnedByOtherExtension([{ name: "pi_subagent" }], "pi_subagent", "pi-bridge-agent.js")).toBe(true);
    expect(
      toolOwnedByOtherExtension([{ name: "pi_subagent" }], "pi_subagent", "pi-bridge-agent.js", true),
    ).toBe(false);
    expect(
      toolOwnerState([{ name: "pi_subagent" }], "pi_subagent", "pi-bridge-agent.js"),
    ).toBe("unknown");
    // 即使已注册过，外来扩展带路径接管同名后也必须重新识别为 foreign
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "/extensions/other-provider.js" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
        true,
      ),
    ).toBe(true);
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: "" } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(true);
    expect(
      toolOwnedByOtherExtension(
        [{ name: "pi_subagent", sourceInfo: { path: 123 } }],
        "pi_subagent",
        "pi-bridge-agent.js",
      ),
    ).toBe(true);
  });

  it("toolOwnerState：absent / self / foreign 判定", () => {
    expect(toolOwnerState([], "pi_subagent", "pi-bridge-agent.js")).toBe("absent");
    expect(
      toolOwnerState([{ name: "x", sourceInfo: { path: "/a/pi-bridge-agent.js" } }], "x", "pi-bridge-agent.js"),
    ).toBe("self");
    expect(
      toolOwnerState([{ name: "x", sourceInfo: { path: "/a/other.js" } }], "x", "pi-bridge-agent.js"),
    ).toBe("foreign");
  });

  it("ownBundleName：未注入构建常量时回退到 SHIM_BUNDLES", () => {
    expect(ownBundleName("agent")).toBe(SHIM_BUNDLES.agent);
    expect(ownBundleName("vscode")).toBe(SHIM_BUNDLES.vscode);
    expect(ownBundleName("ask")).toBe(SHIM_BUNDLES.ask);
  });
});
