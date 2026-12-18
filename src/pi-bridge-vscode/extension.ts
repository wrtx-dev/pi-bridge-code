/**
 * VS Code 能力 shim（`-e dist/pi-bridge-vscode.js`）。
 *
 * 只做三件事（D30）：
 * 1. 按 `PI_BRIDGE_VSCODE_TOOLS` 注册 `vscode_*` 工具（只注册宿主真的实现了的那些）；
 * 2. 每次工具调用用 `ctx.ui.input` 带 `pi-bridge:host:` 前缀往返宿主（宿主在入队前分流）；
 * 3. 在每轮 idle 输入前注入 6 行现场摘要（诊断计数/焦点文件/脏文件/缩进）。
 *
 * 不 import 任何 pi 包（`AGENTS.md §5` 的硬性禁止），只按最小结构声明用到的 API。
 */
import { GOAL_MARKER } from "../shared/constants";
import { ownBundleName, toolOwnedByOtherExtension } from "../shared/tool-owner";
import {
  HOST_CALL_TIMEOUT_MS,
  decodeHostReply,
  encodeHostCall,
  type HostCallReply,
} from "../shared/host-call";

/** 工具清单：名字 → 描述与参数（真正执行全在宿主侧）。 */
interface ToolSpec {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 系统提示 `<tools>` 区的一行说明（模型据此知道有这个工具）。 */
  promptSnippet: string;
  /** 工具专属规则，追加到 `<rules>` 区（必须点名工具）。 */
  promptGuidelines: string[];
}

const DIAGNOSTICS_TOOL: ToolSpec = {
  name: "vscode_diagnostics",
  label: "VS Code diagnostics",
  description:
    "Read the diagnostics VS Code's language servers already report for this workspace, without running a build. " +
    "Optionally filter by severity and by a path substring, and cap the number of lines. " +
    "Use it before guessing why code is broken, and after an edit to confirm the problems are gone.",
  parameters: {
    type: "object",
    properties: {
      severity: { type: "string", enum: ["all", "error", "warning", "info", "hint"], description: "Only this severity. Defaults to all." },
      path: { type: "string", description: "Case-insensitive substring of the workspace-relative path." },
      limit: { type: "number", description: "Maximum number of problems (1-200, default 50)." },
    },
    additionalProperties: false,
  },
  promptSnippet: "Read VS Code diagnostics (compiler/linter errors) without running a build",
  promptGuidelines: [
    "Use vscode_diagnostics to check the current compile/lint errors before guessing why code is broken, and after edits to confirm they are gone.",
  ],
};

/** 摘要工具：只由 `input` 钩子调用，不暴露给模型。 */
export const SUMMARY_TOOL = "context.summary";

/**
 * 摘要的预算（1.2s）：它只是装饰，不能像工具那样等 10s。
 * 宿主慢时就放弃，发送不被拖住（fail-open）。
 */
export const SUMMARY_TIMEOUT_MS = 1_200;

const EDITOR_TOOL: ToolSpec = {
  name: "vscode_editor",
  label: "VS Code editor context",
  description:
    "Read what the editor shows right now: the active file with its selection (or cursor line), the list of visible editors, " +
    "and any diagnostics inside the selection. Use it when the user says 'this code', 'what I selected' or 'the file I have open'.",
  parameters: {
    type: "object",
    properties: {
      what: { type: "string", enum: ["active", "visible", "selection"], description: "Defaults to active." },
    },
    additionalProperties: false,
  },
  promptSnippet: "Read the file/selection the user is looking at in the editor",
  promptGuidelines: [
    "Use vscode_editor when the user says 'this code', 'what I selected' or 'the file I have open' instead of asking them to paste it.",
  ],
};

const LSP_TOOL: ToolSpec = {
  name: "vscode_lsp",
  label: "VS Code language server",
  description:
    "Query VS Code language servers: definition, references, documentSymbol, workspaceSymbol, hover, rename, format. " +
    "Navigation is read-only; rename/format asks the user before applying edits.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["definition", "references", "documentSymbol", "workspaceSymbol", "hover", "rename", "format"],
      },
      path: { type: "string", description: "Workspace-relative path; defaults to the active editor." },
      line: { type: "number", description: "1-based line." },
      column: { type: "number", description: "1-based column." },
      newName: { type: "string", description: "New name for rename." },
      query: { type: "string", description: "Query for workspaceSymbol." },
    },
    required: ["action"],
    additionalProperties: false,
  },
  promptSnippet: "Query VS Code language servers (definitions/references/symbols/hover, rename/format)",
  promptGuidelines: [
    "Use vscode_lsp for go-to-definition, find-references, symbols and hover before falling back to grep; if the language server is unavailable it says so explicitly.",
  ],
};

const TERMINAL_TOOL: ToolSpec = {
  name: "vscode_terminal",
  label: "VS Code terminal",
  description:
    "Run a command in Pi Bridge's own visible VS Code terminal and return exit code + output tail. " +
    "Irreversible commands are rejected outright.",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "Shell command to run." },
      cwd: { type: "string", description: "Working directory (defaults to workspace root)." },
      waitMs: { type: "number", description: "How long to wait for completion (default 15000)." },
    },
    required: ["command"],
    additionalProperties: false,
  },
  promptSnippet: "Run a command in Pi Bridge's visible VS Code terminal",
  promptGuidelines: [
    "Use vscode_terminal when the user asks to run something in the integrated terminal; irreversible commands are rejected.",
  ],
};

/** 已实现的工具集合；新增能力时在这里登记，并在宿主侧同名实现。 */
const TOOLS: Record<string, ToolSpec> = {
  [DIAGNOSTICS_TOOL.name]: DIAGNOSTICS_TOOL,
  [EDITOR_TOOL.name]: EDITOR_TOOL,
  [LSP_TOOL.name]: LSP_TOOL,
  [TERMINAL_TOOL.name]: TERMINAL_TOOL,
};

/** 宿主通过该环境变量告诉 shim：哪些能力可用（逗号分隔的短名或工具名都接受）。 */
export const TOOLS_ENV = "PI_BRIDGE_VSCODE_TOOLS";

/** 能力短名 → 工具名（宿主侧按能力开关写短名）。 */
const CAPABILITY_ALIASES: Record<string, string> = {
  diagnostics: DIAGNOSTICS_TOOL.name,
  editor: EDITOR_TOOL.name,
  lsp: "vscode_lsp",
  terminal: "vscode_terminal",
};

/** pi 扩展 API 的最小结构（只声明用到的）。 */
interface ShimUi {
  input(
    title: string,
    placeholder?: string,
    options?: { blockedKind?: string; timeout?: number; signal?: AbortSignal },
  ): Promise<string | undefined>;
}

interface ShimApi {
  registerTool?(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    promptSnippet?: string;
    promptGuidelines?: string[];
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
      onUpdate?: unknown,
      ctx?: { hasUI?: boolean; ui?: ShimUi },
    ) => Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }>;
  }): void;
  on?(
    event: "input",
    handler: (
      event: { text: string; source?: string; streamingBehavior?: string },
      ctx?: { hasUI?: boolean; ui?: ShimUi; signal?: AbortSignal },
    ) =>
      | { action: "continue" }
      | { action: "transform"; text: string }
      | { action: "handled" }
      | Promise<{ action: "continue" } | { action: "transform"; text: string } | { action: "handled" }>,
  ): void;
  /** 恢复会话后 pi 会按 transcript 还原工具表：需要一个重新注册的时机。 */
  on?(event: "session_start", handler: (event: { reason?: unknown }) => void): void;
  on?(
    event: "before_agent_start",
    handler: (event: { systemPromptOptions?: { promptGuidelines?: string[]; selectedTools?: string[] } }) => void,
  ): void;
  /** 当前工具表 / 激活集：用来确认工具在恢复旧会话后仍可调用。 */
  getAllTools?(): Array<{ name?: unknown; sourceInfo?: { path?: unknown } }>;
  getActiveTools?(): string[];
  setActiveTools?(names: string[]): void;
}

/** 解析 `PI_BRIDGE_VSCODE_TOOLS`；缺省为空（不注册任何工具）。 */
export function parseToolNames(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/**
 * 发起一次宿主调用并取回文本结果。
 *
 * @param ui pi 的 UI 通道（RPC 下变成 `extension_ui_request`）
 * @param tool 工具名
 * @param params 参数
 * @returns 给模型的文本；失败返回可读错误（不抛）
 */
export async function callHost(
  ui: ShimUi,
  tool: string,
  params: Record<string, unknown>,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ text: string; isError?: boolean }> {
  const budget = options.timeoutMs ?? HOST_CALL_TIMEOUT_MS;
  const title = encodeHostCall({ v: 1, tool, params, timeoutMs: budget });
  let raw: string | undefined;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  try {
    // pi 侧看门狗：宿主的事件循环可能被别的扩展堵住，宿主内的超时定时器也不会跑。
    // 同时把 budget 传给 pi 的 `input`（它支持 timeout/signal），这样放弃后 pi 侧
    // 的 pending 请求会被它自己清掉，用户点停止也能立刻结束。
    raw = await Promise.race([
      // 让宿主先到点回包（budget），pi 侧晚 500ms 才自动结算，避免"回包晚于 pi 结算"。
      ui.input(title, "", { timeout: budget + 500, ...(options.signal ? { signal: options.signal } : {}) }),
      new Promise<undefined>((resolve) => {
        watchdog = setTimeout(() => resolve(undefined), budget + 2_000);
      }),
    ]);
  } catch (error) {
    return { text: `vscode bridge failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
  } finally {
    // 成功/失败/超时都要收掉看门狗，别在长驻进程里留定时器。
    if (watchdog !== null) clearTimeout(watchdog);
  }
  if (raw === undefined) {
    return { text: "The VS Code host did not answer (cancelled or timed out); fall back to reading files.", isError: true };
  }
  const reply: HostCallReply = decodeHostReply(raw);
  if (!reply.ok) return { text: `VS Code call failed: ${reply.error}`, isError: true };
  const data = reply.data;
  if (typeof data === "object" && data !== null && typeof (data as { text?: unknown }).text === "string") {
    return { text: (data as { text: string }).text };
  }
  // data 可能是 undefined（能力没返回文本）：不要 JSON.stringify(undefined) 得到 undefined，
  // 那会让调用方 `.trim()` 抛 TypeError。
  if (data === undefined) return { text: "VS Code call returned no text", isError: true };
  return { text: JSON.stringify(data) };
}

/**
 * shim 入口。
 *
 * @param pi pi 的扩展 API
 * @param env 环境变量（测试可注入）
 */
export default function piBridgeVscode(pi: ShimApi, env: NodeJS.ProcessEnv = process.env): void {
  const requested = parseToolNames(env[TOOLS_ENV]);
  // 只认自有属性：环境变量里的 constructor/__proto__ 不能命中 Object.prototype（T223）。
  const aliasOf = (name: string): string =>
    Object.prototype.hasOwnProperty.call(CAPABILITY_ALIASES, name) ? (CAPABILITY_ALIASES[name] ?? name) : name;
  const hasTool = (name: string): boolean => Object.prototype.hasOwnProperty.call(TOOLS, name);
  const names = requested.map(aliasOf);
  // 去重后只保留"宿主要求 + 本 shim 已实现"的交集：批次没到的能力不会假装存在。
  const available = [...new Set(names)].filter(hasTool);
  const skipped = [...new Set(requested.filter((name) => !hasTool(aliasOf(name))))];
  // 一行启动日志：用户在 Output「Pi Bridge (pi)」里能确认 shim 真的加载了、注册了哪些工具。
  // stderr 只给人看，不进协议（rpc-adapter §11 铁律 10 的同类）。
  console.warn(
    `[pi-bridge-vscode] tools=${available.join(",") || "-"} summary=${available.length > 0 ? "on" : "off"}`,
  );
  if (skipped.length > 0) {
    // stderr 只给人看，不进协议（rpc-adapter §11 铁律 10 的同类）。
    console.warn(`[pi-bridge-vscode] 未实现/未知能力已跳过: ${skipped.join(", ")}`);
  }

  /**
   * 注册一个工具（可以重复调用）。
   *
   * 恢复旧会话时要再调一次：pi 会按 transcript 里记录的 system message 还原“激活的工具表”，
   * 而本 shim 是 load 阶段注册的，晚于还原，于是旧会话里看不到 `vscode_*`——但 `<rules>`
   * 里仍在教模型调用它（`unknown tool` 或干脆忽略摘要）。
   *
   * @param spec 工具声明（执行全部转给宿主）
   */
  const registerTool = (spec: ToolSpec): void => {
    pi.registerTool?.({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: spec.parameters,
      promptSnippet: spec.promptSnippet,
      promptGuidelines: spec.promptGuidelines,
      execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
        if (!ctx?.ui || ctx.hasUI === false) {
          return { content: [{ type: "text", text: "vscode bridge: no interactive UI available" }], isError: true };
        }
        if (signal?.aborted) return { content: [{ type: "text", text: "vscode bridge: aborted" }], isError: true };
        const result = await callHost(ctx.ui, spec.name, params ?? {}, signal ? { signal } : {});
        return {
          content: [{ type: "text", text: result.text }],
          ...(result.isError ? { isError: true } : {}),
        };
      },
    });
  };

  /** 工具在表里/激活失败只提示一次：每轮都写 stderr 会变成噪声。 */
  let warnedMissing = false;
  /** “同名工具已被别的扩展占名”的提示也只写一次。 */
  let warnedForeign = false;
  /** 本 shim 实际注册成功的工具名（让位给别的扩展的不算，T142）。 */
  const registeredNames = new Set<string>();
  /** 已成功注册过：避免每轮重复 register 造成提示词抖动。 */
  let registeredAny = false;

  /** 同名工具是否已由别的扩展提供（pi ≥1.8 同名冲突会直接杀掉 pi）。 */
  const ownedByOther = (name: string): boolean =>
    toolOwnedByOtherExtension(
      pi.getAllTools?.(),
      name,
      ownBundleName("vscode"),
      registeredNames.has(name),
    );

  /**
   * 注册能力表里的工具（可以重复调用）：单个失败不带走其余，已被别的扩展占名的让位。
   *
   * **不在 load 阶段注册**（见 `src/shared/tool-owner.ts`）。
   */
  const registerAll = (): string[] => {
    const registeredNow: string[] = [];
    for (const name of available) {
      // 已由本 shim 注册过的名字 + 条目没有路径（旧版 pi）才算自己；有条目带路径时仍按 basename 判归属。
      if (ownedByOther(name)) {
        if (!warnedForeign) {
          warnedForeign = true;
          console.warn(`[pi-bridge-vscode] ${name} 已由另一个扩展提供，本 shim 跳过注册（保持只有一个提供者）`);
        }
        continue;
      }
      try {
        registerTool(TOOLS[name] as ToolSpec);
        registeredNames.add(name);
        registeredNow.push(name);
        registeredAny = true;
      } catch {
        // 注册失败最多是“模型看不到这个工具”，每轮摘要仍要能跑。
      }
    }
    return registeredNow;
  };

  /**
   * 确认工具真的在 pi 的工具表里且已激活；返回**可以写进提示词**的工具名。
   *
   * 规则是“确认了才声明”：没注册成功（`--tools` 过滤、加载失败）或没激活成功时，
   * 不能只把名字塞进 `<rules>` / `selectedTools`——那样模型会看到一个不可调用的声明。
   *
   * @param reregister 是否重新注册（只在会话开始时 true，用于刷新 pi 的工具表）
   * @returns `names` 可写进 `selectedTools`；`verified` 才能 push 点名工具的 guideline
   */
  const ensureToolsActive = (reregister: boolean): { names: string[]; verified: boolean } => {
    // 旧版 pi 没有 `registerTool`：一个工具也没注册，绝不能声明。
    if (available.length === 0 || !pi.registerTool) return { names: [], verified: false };
    try {
      // 不在 load 阶段注册；首次、会话开始刷新或旧版 pi（无 getAllTools）时在这里注册。
      let registeredNow: string[] = [];
      if (reregister || !registeredAny || typeof pi.getAllTools !== "function") {
        registeredNow = registerAll();
      }
      const all = pi.getAllTools?.();
      const active = pi.getActiveTools?.();
      // 激活集为空：不能只塞我们的工具，那会把 read/grep 挤掉；这一轮什么都不声明。
      if (active && active.length === 0) return { names: [], verified: false };
      // 拿不到工具表（旧版 pi）时无法确认表内容：只声明本轮刚注册成功的名字，且不写 guideline。
      if (!all) {
        return { names: available.filter((name) => registeredNow.includes(name)), verified: false };
      }
      // 只认本 shim 注册成功的名字：同名工具由别的扩展提供时即使出现在表里也不得声明/激活（T142）。
      const present = available.filter(
        (name) => registeredNames.has(name) && all.some((tool) => tool.name === name),
      );
      if (present.length === 0) {
        if (!warnedMissing) {
          warnedMissing = true;
          // stderr 只给人看，不进协议（rpc-adapter §11 铁律 10 的同类）。
          console.warn(
            `[pi-bridge-vscode] 工具不在 pi 的工具表里（检查 --tools/--no-tools 或扩展加载报错）: ${available.join(", ")}`,
          );
        }
        return { names: [], verified: false };
      }
      // 拿不到激活集：不改激活集，但也不“确认”已激活（只写 selectedTools）。
      if (!active) return { names: present, verified: false };
      const missing = present.filter((name) => !active.includes(name));
      if (missing.length > 0) {
        if (!pi.setActiveTools) return { names: [], verified: false };
        pi.setActiveTools([...new Set([...active, ...missing])]);
      }
      return { names: present, verified: true };
    } catch {
      // 补激活失败不影响 pi 运行：最多是模型这一轮看不到工具。
      return { names: [], verified: false };
    }
  };

  if (available.length > 0) {
    // 恢复旧会话后必须重新注册：工具表是 pi 按 transcript 重建的，晚于 shim 的 load 阶段。
    pi.on?.("session_start", () => {
      ensureToolsActive(true);
    });
  }

  // 每轮 idle 输入前注入 6 行现场摘要；steer/followUp、斜杠命令、扩展注入的消息、[[pi-goal]] 都不注入。
  // 注入失败（宿主没响应/没 UI）一律 fail-open：原样放行，绝不阻塞发送。
  pi.on?.("input", async (event, ctx) => {
    if (!available.length) return { action: "continue" };
    if (event.source === "extension" || event.streamingBehavior) return { action: "continue" };
    const text = event.text ?? "";
    if (!text.trim() || text.trimStart().startsWith("/")) return { action: "continue" };
    // 目标脚手架（[[pi-goal]]）必须保持"文本以 marker 开头"：目标判定与消息流折叠都靠它。
    if (text.trimStart().startsWith(GOAL_MARKER)) return { action: "continue" };
    if (!ctx?.ui || ctx.hasUI === false) return { action: "continue" };
    const summary = await callHost(ctx.ui, SUMMARY_TOOL, {}, {
      timeoutMs: SUMMARY_TIMEOUT_MS,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    if (summary.isError || !summary.text.trim()) return { action: "continue" };
    return { action: "transform", text: `${summary.text}\n\n${text}` };
  });

  // 工具纪律：先读现场再猜。只在工具确实激活（`verified`）时才点名，否则会出现“规则要求调用未声明的工具”。
  pi.on?.("before_agent_start", (event) => {
    const { names, verified } = ensureToolsActive(false);
    if (names.length === 0) return;
    const options = event.systemPromptOptions;
    // selectedTools 是可变集合：pi 会按它同时刷新工具声明与提示词（恢复会话时提示词仍来自 transcript）。
    const selected = options?.selectedTools;
    if (Array.isArray(selected)) {
      for (const name of names) {
        if (!selected.includes(name)) selected.push(name);
      }
    }
    if (!verified) return;
    const guidelines = options?.promptGuidelines;
    if (!Array.isArray(guidelines)) return;
    const rule = `Before guessing about compile errors or the file the user is looking at, call ${names.join(" / ")}: they read VS Code's live state (language servers, open editors) which is fresher than re-running a build.`;
    if (!guidelines.includes(rule)) guidelines.push(rule);
  });
}
