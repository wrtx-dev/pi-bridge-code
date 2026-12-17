/**
 * 图片负载的共享约束（T150）：webview 选图与宿主组装共用同一份白名单与 base64 校验。
 */

/** 允许的图片 MIME（浏览器 `File.type` 的标准写法）。 */
export const ALLOWED_IMAGE_MIMES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** 是否属于允许的图片 MIME。 */
export function isAllowedImageMime(mime: unknown): mime is string {
  return typeof mime === "string" && ALLOWED_IMAGE_MIMES.includes(mime);
}

export interface NormalizedImageData {
  /** 规范化后的标准 base64（补齐 `=`、无空白）。 */
  data: string;
  /** 解码后的真实字节数。 */
  bytes: number;
}

/**
 * 校验并规范化 base64（T150）：去掉空白、补齐 `=`，非法形状返回 null。
 *
 * 不信任 webview 传来的 `bytes`：上限必须按真实负载计算；允许无填充/含空白的输入是为了
 * 不误伤其它来源，但规范化后才写入 `prompt.images`。
 */
export function normalizeImageBase64(raw: string): NormalizedImageData | null {
  const compact = raw.replace(/\s+/g, "");
  if (compact.length === 0) return null;
  // 只允许字母表字符与末尾 1–2 个 `=`（`AA=A`、`A===` 都算非法）
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  const stripped = compact.replace(/=+$/, "");
  const rem = stripped.length % 4;
  if (rem === 1) return null;
  const hadPadding = compact.length !== stripped.length;
  // 带 padding 的输入长度必须是 4 的倍数且 padding 数量与余数一致
  if (hadPadding && compact.length % 4 !== 0) return null;
  const expectedPadding = rem === 2 ? 2 : rem === 3 ? 1 : 0;
  if (hadPadding && compact.length - stripped.length !== expectedPadding) return null;
  const padded = stripped + (rem === 2 ? "==" : rem === 3 ? "=" : "");
  const bytes = (padded.length / 4) * 3 - expectedPadding;
  return { data: padded, bytes };
}
