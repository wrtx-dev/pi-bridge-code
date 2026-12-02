/**
 * 审批 → 撤销集成：真实提案文件 + 临时 git 仓库 + 真实 git 命令。
 *
 * 不经过 VS Code，但覆盖 host 里最容易出错的那段编排：
 * readProposalDetail → 分类 applied/created → git restore / git clean。
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalLedger } from "../src/extension/core/approval-ledger";
import { readProposalDetail } from "../src/extension/core/approvals";
import { cleanUntracked, isTracked, restoreFiles } from "../src/extension/core/git";

const execFileAsync = promisify(execFile);

function hasGit(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const GIT = hasGit();
const dirs: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe.skipIf(!GIT)("审批账本 + git 撤销（集成）", () => {
  it("提案里的修改文件被 restore、新建文件被 clean", async () => {
    const repo = await tempDir("pi-bridge-ledger-repo-");
    const spool = await tempDir("pi-bridge-ledger-spool-");

    await git(repo, "init", "-q");
    // Windows 的全局 core.autocrlf 默认为 true，restore 会把换行改成 CRLF。
    await git(repo, "config", "core.autocrlf", "false");
    await git(repo, "config", "user.email", "test@example.com");
    await git(repo, "config", "user.name", "Test");
    await writeFile(join(repo, "tracked.txt"), "old\n");
    await git(repo, "add", "tracked.txt");
    await git(repo, "commit", "-q", "-m", "init");

    // 模拟 agent 写入：改 tracked、建 created。
    await writeFile(join(repo, "tracked.txt"), "new\n");
    await writeFile(join(repo, "created.txt"), "new file\n");

    await writeFile(
      join(spool, "tc-1.json"),
      JSON.stringify(
        {
          toolCallId: "tc-1",
          toolName: "edit",
          command: null,
          files: [
            { path: "tracked.txt", existed: true, before: "old\n", after: "new\n" },
            { path: "created.txt", existed: false, before: null, after: "new file\n" },
          ],
        },
        null,
        2,
      ),
    );

    const changes: number[] = [];
    const ledger = new ApprovalLedger({
      readProposal: (toolCallId) => readProposalDetail(spool, toolCallId),
      isTracked: (path) => isTracked(repo, path),
      restore: (paths) => restoreFiles(repo, paths),
      clean: (paths) => cleanUntracked(repo, paths),
      onChange: (count) => changes.push(count),
    });

    expect(await ledger.rememberProposal("tc-1")).toBeUndefined();
    expect(ledger.count).toBe(2);
    expect(changes).toEqual([2]);

    await expect(ledger.revert()).resolves.toBe(2);
    expect(await readFile(join(repo, "tracked.txt"), "utf8")).toBe("old\n");
    await expect(stat(join(repo, "created.txt"))).rejects.toThrow();
    expect(ledger.count).toBe(0);
    expect(changes).toEqual([2, 0]);
  });

  it("auto 模式按 git tracked 归类后也能撤销", async () => {
    const repo = await tempDir("pi-bridge-ledger-auto-");
    await git(repo, "init", "-q");
    // Windows 的全局 core.autocrlf 默认为 true，restore 会把换行改成 CRLF。
    await git(repo, "config", "core.autocrlf", "false");
    await git(repo, "config", "user.email", "test@example.com");
    await git(repo, "config", "user.name", "Test");
    await writeFile(join(repo, "tracked.txt"), "old\n");
    await git(repo, "add", "tracked.txt");
    await git(repo, "commit", "-q", "-m", "init");

    await writeFile(join(repo, "tracked.txt"), "changed\n");
    await writeFile(join(repo, "auto-created.txt"), "created\n");

    const ledger = new ApprovalLedger({
      readProposal: async () => null,
      isTracked: (path) => isTracked(repo, path),
      restore: (paths) => restoreFiles(repo, paths),
      clean: (paths) => cleanUntracked(repo, paths),
      onChange: () => undefined,
    });

    await ledger.recordAuto("tracked.txt");
    await ledger.recordAuto("auto-created.txt", false);
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["auto-created.txt"] });

    await expect(ledger.revert()).resolves.toBe(2);
    expect(await readFile(join(repo, "tracked.txt"), "utf8")).toBe("old\n");
    await expect(stat(join(repo, "auto-created.txt"))).rejects.toThrow();
  });
});
