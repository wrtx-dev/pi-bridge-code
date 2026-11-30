import { describe, expect, it, vi } from "vitest";
import { cleanUntracked, isGitRepo, restoreFiles, safePaths, type GitRunner } from "../src/extension/core/git";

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
  });
});
