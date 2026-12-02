/**
 * git 撤销（决策 D4：v1 不维护文件快照，撤销 = `git restore`）。
 *
 * 通过注入的执行器调用 git，便于单测；路径先做安全过滤，
 * 只允许提案里的工作区相对路径。
 */
import { execFile } from "node:child_process";
import { isAbsolute, win32 } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** 所有 git 调用都按字面 pathspec：提案路径是不可信输入，不能被当成 glob/magic。 */
const GIT_ENV = { ...process.env, GIT_LITERAL_PATHSPECS: "1" };

export interface GitResult {
  stdout: string;
  stderr: string;
}

export type GitRunner = (cwd: string, args: readonly string[]) => Promise<GitResult>;

/** 默认执行器：10s 超时、1MB 输出上限，不做 shell 拼接。 */
export const runGit: GitRunner = async (cwd, args) => {
  const { stdout, stderr } = await execFileAsync("git", [...args], {
    cwd,
    timeout: 10_000,
    maxBuffer: 1024 * 1024,
    env: GIT_ENV,
  });
  return { stdout, stderr };
};

/** 判断目录是否在 git 工作树内；任何错误都按"不是 git 仓库"处理。 */
export async function isGitRepo(cwd: string, run: GitRunner = runGit): Promise<boolean> {
  try {
    const { stdout } = await run(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

/**
 * 过滤不安全的路径：绝对路径（POSIX / Windows 盘符 / UNC）、`..` 段、选项样式的 `-` 开头。
 *
 * 同时按 `/` 与 `\` 归一化：Windows 上的 `..\..\x` 不能绕过检查。
 */
export function safePaths(paths: readonly string[]): string[] {
  return paths.filter((path) => {
    // `:` 开头是 git pathspec magic（如 `:(top)**`），必须按字面路径拒绝。
    if (path.length === 0 || path.startsWith("-") || path.startsWith(":")) return false;
    if (isAbsolute(path) || win32.isAbsolute(path) || /^[A-Za-z]:/.test(path)) return false;
    const normalized = path.replace(/\\/g, "/");
    return !normalized.split("/").includes("..");
  });
}

/** 判断文件是否被 git 跟踪（auto 模式下决定用 restore 还是 clean）。 */
export async function isTracked(
  cwd: string,
  path: string,
  run: GitRunner = runGit,
): Promise<boolean> {
  if (safePaths([path]).length === 0) return false;
  try {
    await run(cwd, ["ls-files", "--error-unmatch", "--", path]);
    return true;
  } catch {
    return false;
  }
}

/**
 * 删除被 agent 新建的未跟踪文件（`git restore` 对 untracked 无效）。
 *
 * @returns 实际处理的路径数
 */
export async function cleanUntracked(
  cwd: string,
  paths: readonly string[],
  run: GitRunner = runGit,
): Promise<number> {
  const safe = safePaths(paths);
  if (safe.length === 0) return 0;
  await run(cwd, ["clean", "-f", "--", ...safe]);
  return safe.length;
}

/**
 * 用 `git restore -- <paths>` 撤销指定文件。
 *
 * @throws git 失败时抛错，由调用方转成用户可见的提示
 */
export async function restoreFiles(
  cwd: string,
  paths: readonly string[],
  run: GitRunner = runGit,
): Promise<number> {
  const safe = safePaths(paths);
  if (safe.length === 0) return 0;
  await run(cwd, ["restore", "--", ...safe]);
  return safe.length;
}
