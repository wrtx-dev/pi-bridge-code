/**
 * 远程工作区判断（`docs/architecture.md §3.4`）。
 *
 * 只测两个纯函数：远端与否决定「导出的文件怎么打开」，以及状态抽屉「环境」行显示什么。
 */
import { describe, expect, it } from "vitest";
import { exportOpenBehavior, isRemoteWorkspace, remoteLabel } from "../src/extension/core/remote";

describe("远程工作区", () => {
  it("识别远端：ssh-remote / dev-container / codespaces 都算，本地与 none 不算", () => {
    expect(isRemoteWorkspace("ssh-remote+myhost")).toBe(true);
    expect(isRemoteWorkspace("dev-container")).toBe(true);
    expect(isRemoteWorkspace("codespaces")).toBe(true);
    expect(isRemoteWorkspace(undefined)).toBe(false);
    expect(isRemoteWorkspace(null)).toBe(false);
    expect(isRemoteWorkspace("")).toBe(false);
    expect(isRemoteWorkspace("none")).toBe(false);
    expect(isRemoteWorkspace(" NONE ")).toBe(false);
  });

  it("导出的产物：本地交给系统打开，远端只在资源管理器定位", () => {
    expect(exportOpenBehavior(undefined)).toBe("open");
    expect(exportOpenBehavior("ssh-remote+myhost")).toBe("reveal");
  });

  it("环境行：本地返回 null（交给 i18n），远端返回原始名", () => {
    expect(remoteLabel(undefined)).toBeNull();
    expect(remoteLabel("dev-container")).toBe("dev-container");
  });
});
