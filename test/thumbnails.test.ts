/**
 * 工具卡片缩略图（T28）：只读工作区内的图片，且限制体积。
 *
 * 纯函数 + 端口注入，不碰真实文件系统。
 */
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_THUMBNAIL_BYTES,
  imageMimeFor,
  loadThumbnail,
  resolveThumbnailPath,
} from "../src/extension/core/thumbnails";

const CWD = resolve("/work/repo");

describe("缩略图路径与类型", () => {
  it("只认图片扩展名", () => {
    expect(imageMimeFor("a.PNG")).toBe("image/png");
    expect(imageMimeFor("docs/b.webp")).toBe("image/webp");
    expect(imageMimeFor("c.svg")).toBe("image/svg+xml");
    expect(imageMimeFor("d.ts")).toBeNull();
    expect(imageMimeFor("noext")).toBeNull();
  });

  it("解析到工作区内；越界与相对逃逸都拒绝", () => {
    // 实现里用的是 resolve，期望值也用 resolve（Windows 会补盘符）。
    expect(resolveThumbnailPath(CWD, "img/a.png")).toBe(resolve(CWD, "img/a.png"));
    expect(resolveThumbnailPath(CWD, "./img/a.png")).toBe(resolve(CWD, "img/a.png"));
    expect(resolveThumbnailPath(CWD, resolve(CWD, "b.jpg"))).toBe(resolve(CWD, "b.jpg"));
    expect(resolveThumbnailPath(CWD, "../secret.png")).toBeNull();
    expect(resolveThumbnailPath(CWD, "/etc/passwd.png")).toBeNull();
    expect(resolveThumbnailPath(CWD, "notes.md")).toBeNull();
    // `..foo.png` 是合法文件名，不算越界（T238）。
    expect(resolveThumbnailPath(CWD, "..foo.png")).toBe(resolve(CWD, "..foo.png"));
  });
});

describe("读取缩略图", () => {
  const readFile = async (): Promise<Buffer> => Buffer.from("fake-image-bytes");
  const ports = (size: number | Error) => ({
    cwd: CWD,
    readFile,
    stat: async () => {
      if (size instanceof Error) throw size;
      return { size };
    },
  });

  it("正常图片编码成 data URL", async () => {
    const result = await loadThumbnail("img/a.png", ports(1024));
    expect(result?.mime).toBe("image/png");
    expect(result?.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("超过上限不读（避免撑爆 webview 堆）", async () => {
    expect(await loadThumbnail("img/a.png", ports(MAX_THUMBNAIL_BYTES + 1))).toBeNull();
    expect(await loadThumbnail("img/a.png", ports(0))).toBeNull();
  });

  it("读失败、非图片、越界都静默返回 null", async () => {
    const error = Object.assign(new Error("EACCES"), { code: "EACCES" });
    expect(await loadThumbnail("img/a.png", ports(error))).toBeNull();
    expect(await loadThumbnail("notes.md", ports(10))).toBeNull();
    expect(await loadThumbnail("../x.png", ports(10))).toBeNull();
  });

  it("工作区内软链指向工作区外：realpath 校验拒绝（T238）", async () => {
    const linked = {
      ...ports(1024),
      realpath: async (path: string) => (path === CWD ? CWD : resolve("/etc/secret.png")),
    };
    expect(await loadThumbnail("img/a.png", linked)).toBeNull();
    const inside = {
      ...ports(1024),
      realpath: async (path: string) => (path === CWD ? CWD : resolve(CWD, "img/a.png")),
    };
    expect((await loadThumbnail("img/a.png", inside))?.mime).toBe("image/png");
  });
});
