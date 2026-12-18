/**
 * 工具卡片的图片缩略图（T28）。
 *
 * 只在 webview 主动请求时才读盘：卡片渲染不携带 base64，避免 transcript 补丁变胖
 * （`performance.md §1.6`）。安全边界：
 * - 只读工作区内的文件（越界直接拒绝）
 * - 只读图片扩展名
 * - 只读 ≤ 400KB 的文件（缩略图不值得撑爆 webview 堆）
 * - 读不到就返回 null，卡片静默不显示，不弹错
 */
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

/** 预览用图片上限：超过这个大小直接放弃（不是错误，只是不显示缩略图）。 */
export const MAX_THUMBNAIL_BYTES = 400 * 1024;

/** 支持的图片扩展名 → MIME。 */
const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};

/** 扩展名对应的 MIME；不是图片返回 null。 */
export function imageMimeFor(path: string): string | null {
  return MIME[extname(path).toLowerCase()] ?? null;
}

/**
 * 把工具卡片里的路径解析成可读的工作区绝对路径。
 *
 * @returns 合法时返回绝对路径；越界或不是图片返回 null
 */
export function resolveThumbnailPath(cwd: string, target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || imageMimeFor(trimmed) === null) return null;
  const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(cwd, trimmed);
  const rel = relative(cwd, abs);
  // `..foo.png` 是合法文件名，不能只用 startsWith("..") 误伤（T238）。
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return abs.split(sep).join(sep);
}

export interface ThumbnailPorts {
  readFile: (path: string) => Promise<Buffer>;
  stat: (path: string) => Promise<{ size: number }>;
  /** 可选：真实路径解析，防止工作区内软链指向工作区外的图片（T238）。 */
  realpath?: (path: string) => Promise<string>;
  cwd: string;
}

/**
 * 读一张图片并编码成 data URL；任何一步不满足就返回 null。
 *
 * @param target 卡片里的原始路径（相对或绝对）
 */
export async function loadThumbnail(
  target: string,
  ports: ThumbnailPorts,
): Promise<{ dataUrl: string; mime: string } | null> {
  const abs = resolveThumbnailPath(ports.cwd, target);
  if (!abs) return null;
  const mime = imageMimeFor(abs);
  if (!mime) return null;
  try {
    if (ports.realpath) {
      const realCwd = await ports.realpath(ports.cwd);
      const realAbs = await ports.realpath(abs);
      const realRel = relative(realCwd, realAbs);
      if (realRel === "" || realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
        return null;
      }
    }
    const info = await ports.stat(abs);
    if (info.size <= 0 || info.size > MAX_THUMBNAIL_BYTES) return null;
    const buffer = await ports.readFile(abs);
    return { dataUrl: `data:${mime};base64,${buffer.toString("base64")}`, mime };
  } catch {
    return null;
  }
}
