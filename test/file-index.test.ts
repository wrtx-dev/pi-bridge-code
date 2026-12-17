import { afterEach, describe, expect, it } from "vitest";
import * as vscodeModule from "vscode";
import { WorkspaceFileIndex } from "../src/extension/views/file-index";
import { Uri } from "vscode";

const workspace = (vscodeModule as unknown as { workspace: { findFiles: unknown } }).workspace;
const originalFindFiles = workspace.findFiles;

afterEach(() => {
  workspace.findFiles = originalFindFiles;
});

describe("WorkspaceFileIndex（T175）", () => {
  it("并发 search 共享一次 findFiles；失效后在途结果不写回缓存", async () => {
    let calls = 0;
    const gate: { release?: (value: unknown[]) => void } = {};
    workspace.findFiles = () => {
      calls += 1;
      return new Promise((resolve) => {
        gate.release = resolve;
      });
    };
    const index = new WorkspaceFileIndex();
    // 两个参数只用于触发 search
    const a = index.search("a");
    const b = index.search("b");
    expect(calls).toBe(1);
    index.invalidate();
    gate.release?.([Uri.file("/w/old.ts")]);
    await Promise.all([a, b]);
    // 失效后缓存未被旧结果填充：下一次 search 重新扫描
    workspace.findFiles = async () => {
      calls += 1;
      return [Uri.file("/w/new.ts")];
    };
    const items = await index.search("new");
    expect(calls).toBe(2);
    expect(items.length).toBeGreaterThan(0);
  });

  it("findFiles 拒绝时返回空候选而不抛出", async () => {
    workspace.findFiles = async () => {
      throw new Error("boom");
    };
    const index = new WorkspaceFileIndex();
    await expect(index.search("a")).resolves.toEqual([]);
  });
});
