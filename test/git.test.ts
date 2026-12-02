import { describe, expect, it, vi } from "vitest";
import {
  cleanUntracked,
  isGitRepo,
  isTracked,
  restoreFiles,
  safePaths,
  type GitRunner,
} from "../src/extension/core/git";

describe("git 撤销", () => {
  it("isGitRepo 识别工作树与失败", async () => {
    const yes: GitRunner = vi.fn().mockResolvedValue({ stdout: "true\n", stderr: "" });
    expect(await isGitRepo("/repo", yes)).toBe(true);

    const no: GitRunner = vi.fn().mockRejectedValue(new Error("not a git repository"));
    expect(await isGitRepo("/repo", no)).toBe(false);
  });

  it("restoreFiles 只传安全路径，并用 -- 分隔", async () => {
    const run: GitRunner = vi.fn().mockResolvedValue({ stdout: "", stderr: "" });
    const count = await restoreFiles(
      "/repo",
      ["src/a.ts", "../outside.ts", "/etc/passwd", "-rf", "src/b.ts"],
      run,
    );

    expect(count).toBe(2);
    expect(run).toHaveBeenCalledWith("/repo", ["restore", "--", "src/a.ts", "src/b.ts"]);
  });

  it("isTracked 用 ls-files 判断", async () => {
    const tracked: GitRunner = vi.fn().mockResolvedValue({ stdout: "src/a.ts", stderr: "" });
    expect(await isTracked("/repo", "src/a.ts", tracked)).toBe(true);

    const untracked: GitRunner = vi.fn().mockRejectedValue(new Error("did not match"));
    expect(await isTracked("/repo", "new.ts", untracked)).toBe(false);
    expect(await isTracked("/repo", "../x", untracked)).toBe(false);
  });

  it("新建文件用 git clean 删除", async () => {
    const run: GitRunner = vi.fn().mockResolvedValue({ stdout: "", stderr: "" });
    expect(await cleanUntracked("/repo", ["new.ts", "../x"], run)).toBe(1);
    expect(run).toHaveBeenCalledWith("/repo", ["clean", "-f", "--", "new.ts"]);
  });

  it("没有安全路径时不调用 git", async () => {
    const run: GitRunner = vi.fn();
    expect(await restoreFiles("/repo", ["../x"], run)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("safePaths 保留嵌套相对路径", () => {
    expect(safePaths(["a/b/c.ts", "d.ts"])).toEqual(["a/b/c.ts", "d.ts"]);
    // `..foo` 是合法文件名，不是 `..` 段。
    expect(safePaths(["..foo", "a/..bar"])).toEqual(["..foo", "a/..bar"]);
  });

  it("safePaths 拒绝 Windows 绝对路径/反斜杠穿越", () => {
    expect(safePaths(["C:\\Windows\\x", "C:foo", "\\\\server\\share\\x", "..\\..\\x", "\\abs"])).toEqual([]);
    // git pathspec magic：按字面路径拒绝。
    expect(safePaths([":(top)**", ":/*", "*"])).toEqual(["*"]);
  });
});
