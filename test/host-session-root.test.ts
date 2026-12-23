import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionContext } from "vscode";
import * as vscode from "./stubs/vscode";

const ENV_KEYS = ["PI_CODING_AGENT_SESSION_DIR", "PI_CODING_AGENT_DIR"] as const;

describe("PiBridgeHost.sessionRoot（T247）", () => {
  const previousEnv = new Map<string, string | undefined>();
  const dirs: string[] = [];

  /** 建一个临时目录并在用例结束后清理。 */
  async function tempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  /** 保存/恢复环境变量，避免测试间互相污染。 */
  function setEnv(key: string, value: string | undefined): void {
    if (!previousEnv.has(key)) previousEnv.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  afterEach(async () => {
    vscode.__stub.config.clear();
    for (const key of ENV_KEYS) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      previousEnv.delete(key);
    }
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  /** 构造宿主并读取私有 sessionRoot；不调用 initialize，不启动 pi。 */
  async function resolveRoot(): Promise<string> {
    const { PiBridgeHost } = await import("../src/extension/host");
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file("/tmp/pi-bridge-session-root-test"),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    try {
      return await (host as unknown as { sessionRoot(): Promise<string> }).sessionRoot();
    } finally {
      await host.dispose();
    }
  }

  it("优先级：sessionDir > 环境变量 > pi settings.json > agentDir/sessions > 默认目录", async () => {
    for (const key of ENV_KEYS) setEnv(key, undefined);
    const agentDir = await tempDir("pi-agent-");
    const explicitDir = await tempDir("explicit-sessions-");
    const envDir = await tempDir("env-sessions-");

    vscode.__stub.config.set("sessionDir", explicitDir);
    vscode.__stub.config.set("agentDir", agentDir);
    await expect(resolveRoot()).resolves.toBe(explicitDir);

    const homeSession = join(homedir(), "pi-bridge-test-sessions");
    vscode.__stub.config.set("sessionDir", "~/pi-bridge-test-sessions");
    await expect(resolveRoot()).resolves.toBe(homeSession);

    vscode.__stub.config.delete("sessionDir");
    setEnv("PI_CODING_AGENT_SESSION_DIR", envDir);
    await expect(resolveRoot()).resolves.toBe(envDir);

    setEnv("PI_CODING_AGENT_SESSION_DIR", undefined);
    const piSettingsDir = await tempDir("pi-settings-sessions-");
    await writeFile(join(agentDir, "settings.json"), JSON.stringify({ sessionDir: piSettingsDir }));
    await expect(resolveRoot()).resolves.toBe(piSettingsDir);

    // 相对路径按工作区根解析（与 pi 子进程 cwd 同源）；损坏的 JSON 回退 agentDir/sessions。
    await writeFile(join(agentDir, "settings.json"), JSON.stringify({ sessionDir: "relative-sessions" }));
    await expect(resolveRoot()).resolves.toBe(resolve(process.cwd(), "relative-sessions"));

    await writeFile(join(agentDir, "settings.json"), "{not json");
    await expect(resolveRoot()).resolves.toBe(join(agentDir, "sessions"));

    vscode.__stub.config.set("agentDir", "~/pi-bridge-test-agent");
    await expect(resolveRoot()).resolves.toBe(join(homedir(), "pi-bridge-test-agent", "sessions"));

    vscode.__stub.config.delete("agentDir");
    const envAgentDir = await tempDir("env-agent-");
    setEnv("PI_CODING_AGENT_DIR", envAgentDir);
    await expect(resolveRoot()).resolves.toBe(join(envAgentDir, "sessions"));

    setEnv("PI_CODING_AGENT_DIR", undefined);
    await expect(resolveRoot()).resolves.toBe(join(homedir(), ".pi", "agent", "sessions"));
  });

  it("相对路径配置与环境变量按工作区根解析（与 pi 子进程 cwd 同源，T250）", async () => {
    for (const key of ENV_KEYS) setEnv(key, undefined);
    const workspace = process.cwd();

    vscode.__stub.config.set("sessionDir", "relative/sessions");
    vscode.__stub.config.set("agentDir", "relative/agent");
    await expect(resolveRoot()).resolves.toBe(resolve(workspace, "relative/sessions"));

    vscode.__stub.config.delete("sessionDir");
    setEnv("PI_CODING_AGENT_SESSION_DIR", "env-relative/sessions");
    await expect(resolveRoot()).resolves.toBe(resolve(workspace, "env-relative/sessions"));

    setEnv("PI_CODING_AGENT_SESSION_DIR", undefined);
    await expect(resolveRoot()).resolves.toBe(join(resolve(workspace, "relative/agent"), "sessions"));

    vscode.__stub.config.delete("agentDir");
    setEnv("PI_CODING_AGENT_DIR", '"~/pi-bridge-test-env-agent"');
    await expect(resolveRoot()).resolves.toBe(join(homedir(), "pi-bridge-test-env-agent", "sessions"));
  });

  it("readConfig 统一展开/解析 agentDir/sessionDir，扫描与传参同源（T247/T250）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file("/tmp/pi-bridge-session-root-test"),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    vscode.__stub.config.set("agentDir", "~/pi-bridge-test-agent");
    vscode.__stub.config.set("sessionDir", "~/pi-bridge-test-sessions");
    let host = new PiBridgeHost(context);
    try {
      const config = (host as unknown as { readConfig(): { agentDir: string; sessionDir: string } }).readConfig();
      expect(config.agentDir).toBe(join(homedir(), "pi-bridge-test-agent"));
      expect(config.sessionDir).toBe(join(homedir(), "pi-bridge-test-sessions"));
    } finally {
      await host.dispose();
    }

    vscode.__stub.config.set("agentDir", "rel-agent");
    vscode.__stub.config.set("sessionDir", "rel-sessions");
    host = new PiBridgeHost(context);
    try {
      const config = (host as unknown as { readConfig(): { agentDir: string; sessionDir: string } }).readConfig();
      expect(config.agentDir).toBe(resolve(process.cwd(), "rel-agent"));
      expect(config.sessionDir).toBe(resolve(process.cwd(), "rel-sessions"));
    } finally {
      await host.dispose();
    }
  });

  it("pi settings.json 相对 sessionDir 优先按已设 workspaceCwd 解析（T250）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const agentDir = await tempDir("pi-agent-ws-");
    const workspace = await tempDir("ws-root-");
    await writeFile(join(agentDir, "settings.json"), JSON.stringify({ sessionDir: "inside-ws" }));
    vscode.__stub.config.set("agentDir", agentDir);
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file("/tmp/pi-bridge-session-root-test"),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    try {
      (host as unknown as { workspaceCwd: string | null }).workspaceCwd = workspace;
      await expect(
        (host as unknown as { sessionRoot(): Promise<string> }).sessionRoot(),
      ).resolves.toBe(resolve(workspace, "inside-ws"));
    } finally {
      await host.dispose();
    }
  });
});
