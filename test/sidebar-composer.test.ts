/**
 * 输入框追加的传输层（`SidebarViewProvider.appendComposer`）。
 *
 * 这条路径承载两类"先于视图存在"的追加：编辑器 Add to Pi Bridge，
 * 以及 Copilot 回答里的「在 Pi Bridge 中继续」。webview 未就绪时直接 postMessage
 * 会被丢掉，所以必须有缓存与补发，这里把三种时序都钉住。
 */
import { afterEach, describe, expect, it } from "vitest";
import * as vscode from "./stubs/vscode";
import { SidebarViewProvider } from "../src/extension/views/sidebar";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import type { HostToWebview } from "../src/shared/protocol";

/** 造一个假 WebviewView：记录 postMessage 与三个回调。 */
function fakeView() {
  const posted: HostToWebview[] = [];
  const callbacks: {
    message?: (message: unknown) => void;
    dispose?: () => void;
    visibility?: () => void;
  } = {};
  const view = {
    visible: true,
    badge: undefined as unknown,
    webview: {
      options: {},
      html: "",
      // renderHtml 会用到这两个（与 host.integration 的假 view 一致），缺了会走异常页分支。
      cspSource: "vscode-webview://test",
      asWebviewUri: (uri: unknown) => uri,
      async postMessage(message: HostToWebview) {
        posted.push(message);
      },
      onDidReceiveMessage(callback: (message: unknown) => void) {
        callbacks.message = callback;
        return { dispose: () => undefined };
      },
    },
    onDidChangeVisibility(callback: () => void) {
      callbacks.visibility = callback;
      return { dispose: () => undefined };
    },
    onDidDispose(callback: () => void) {
      callbacks.dispose = callback;
      return { dispose: () => undefined };
    },
  };
  return { view, posted, callbacks };
}

/** 只取 composer/append 消息的文本。 */
function appended(posted: HostToWebview[]): string[] {
  return posted.flatMap((message) => (message.kind === "composer/append" ? [message.text] : []));
}

/** 每个用例创建的 provider：用例结束统一 dispose，避免残留定时器/监听。 */
const providers: SidebarViewProvider[] = [];

afterEach(() => {
  for (const provider of providers.splice(0)) provider.dispose();
});

function createProvider() {
  const vm = new SessionViewModel("zh-CN");
  // 桩里的 `vscode` 模块形状与真机一致，但类型上不是同一个 `Uri`；转一下即可。
  const extensionUri = vscode.Uri.file(process.cwd()) as unknown as Parameters<typeof SidebarViewProvider.prototype.resolveWebviewView>[0];
  const provider = new SidebarViewProvider(
    extensionUri as never,
    vm,
    { onMessage: () => undefined },
    () => undefined,
  );
  providers.push(provider);
  return provider;
}

describe("SidebarViewProvider.appendComposer", () => {
  it("webview ready 之后立即发出", async () => {
    const provider = createProvider();
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });

    provider.appendComposer("  追加这段  ");
    expect(appended(posted)).toEqual(["追加这段"]);
  });

  it("视图还没有 ready 时先缓存，ready 后一次补发", async () => {
    const provider = createProvider();
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);

    // 脚本还没 ready：此刻 postMessage 会被 webview 丢掉。
    provider.appendComposer("第一句");
    provider.appendComposer("第二句");
    expect(appended(posted)).toEqual([]);

    callbacks.message?.({ kind: "webview/ready" });
    expect(appended(posted)).toEqual(["第一句\n\n第二句"]);
  });

  it("侧边栏隐藏后重新缓存，避免发进已销毁的 webview", async () => {
    const provider = createProvider();
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    provider.appendComposer("可见时");
    expect(appended(posted)).toEqual(["可见时"]);

    view.visible = false;
    callbacks.visibility?.();
    provider.appendComposer("隐藏时");
    expect(appended(posted)).toEqual(["可见时"]);

    view.visible = true;
    callbacks.visibility?.();
    callbacks.message?.({ kind: "webview/ready" });
    expect(appended(posted)).toEqual(["可见时", "隐藏时"]);
  });

  it("dispose 之后不再接收待发消息（迟到的按钮点击不会积压）", async () => {
    const provider = createProvider();
    provider.dispose();
    provider.appendComposer("迟到的请求");
    const { view, posted, callbacks } = fakeView();
    // dispose 后再 resolve 也不应挂监听或写 html。
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    expect(appended(posted)).toEqual([]);
    // 真的没挂监听、没写骨架：回调仍不存在，html 也没被替换。
    expect(callbacks.message).toBeUndefined();
    expect(view.webview.html).toBe("");
  });

  it("空白文本不追加，也不污染缓存", async () => {
    const provider = createProvider();
    provider.appendComposer("   ");
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    expect(appended(posted)).toEqual([]);
  });

  it("重新 resolve（Reload Webviews）后要等新的 ready 才直发", async () => {
    const provider = createProvider();
    const first = fakeView();
    await provider.resolveWebviewView(first.view as never);
    first.callbacks.message?.({ kind: "webview/ready" });

    // 同一 provider 再次 resolve：新文档尚未 ready。
    const second = fakeView();
    await provider.resolveWebviewView(second.view as never);
    provider.appendComposer("重新加载后");
    expect(appended(second.posted)).toEqual([]);

    second.callbacks.message?.({ kind: "webview/ready" });
    expect(appended(second.posted)).toEqual(["重新加载后"]);
  });

  it("旧视图的迟到 dispose / ready 不影响新视图", async () => {
    const provider = createProvider();
    const first = fakeView();
    await provider.resolveWebviewView(first.view as never);
    first.callbacks.message?.({ kind: "webview/ready" });

    const second = fakeView();
    await provider.resolveWebviewView(second.view as never);
    second.callbacks.message?.({ kind: "webview/ready" });

    // 旧 webview 文档被回收时可能晚于新 resolve 才回调。
    first.callbacks.dispose?.();
    provider.appendComposer("新视图仍然收得到");
    expect(appended(second.posted)).toEqual(["新视图仍然收得到"]);
  });

  it("切换会话时丢掉排队消息（不能把选区串到另一个会话）", async () => {
    const provider = createProvider();
    provider.appendComposer("上一个会话的尾巴");

    provider.setViewModel(new SessionViewModel("zh-CN"));
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    expect(appended(posted)).toEqual([]);
  });

  it("pill / mention 也排队并按序补发", async () => {
    const provider = createProvider();
    provider.postWhenReady({ kind: "composer/mention", path: "src/a.ts" });
    provider.appendComposer("看这个");

    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    // 先 mention 后 append：顺序不能颠倒。
    const kinds = posted.flatMap((message) =>
      message.kind === "composer/mention" ? ["mention"] : message.kind === "composer/append" ? ["append"] : [],
    );
    expect(kinds).toEqual(["mention", "append"]);
  });

  it("队列入超过上限时丢最早一条，避免无限持有选区代码", async () => {
    const logs: string[] = [];
    const vm = new SessionViewModel("zh-CN");
    const provider = new SidebarViewProvider(
      vscode.Uri.file(process.cwd()) as never,
      vm,
      { onMessage: () => undefined },
      (line) => logs.push(line),
    );
    providers.push(provider);
    for (let index = 0; index < 51; index += 1) {
      provider.postWhenReady({ kind: "composer/mention", path: `src/f${index}.ts` });
    }
    const { view, posted, callbacks } = fakeView();
    await provider.resolveWebviewView(view as never);
    callbacks.message?.({ kind: "webview/ready" });
    const mentions = posted.flatMap((message) => (message.kind === "composer/mention" ? [message.path] : []));
    expect(mentions).toHaveLength(50);
    expect(mentions[0]).toBe("src/f1.ts");
    expect(logs.some((line) => line.includes("丢弃最早一条"))).toBe(true);
  });
});
