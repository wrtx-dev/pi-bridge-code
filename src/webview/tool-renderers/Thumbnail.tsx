/**
 * 工具卡片里的图片缩略图（T28）。
 *
 * 只在卡片挂载时请求一次（按 path 缓存到 store，`null` 表示不可用，不重试）：
 * 宿主负责工作区边界、图片类型与体积上限，webview 只负责显示。
 */
import { useEffect, type ReactNode } from "react";
import { postToHost } from "../bridge";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { isImagePath, type ToolNode } from "../tool-renderers/registry";

export function Thumbnail({ node }: { node: ToolNode }): ReactNode {
  const path = String(node.args.path ?? node.args.file_path ?? node.args.file ?? "");
  const cached = useAppStore((store) => (path ? store.thumbnails[path] : undefined));
  const setThumbnail = useAppStore((store) => store.setThumbnail);

  const isImage = isImagePath(path);
  const requested = cached !== undefined;

  useEffect(() => {
    if (!isImage || requested) return;
    postToHost({ kind: "tool/thumbnail/request", requestId: path, path });
  }, [isImage, path, requested]);

  // 回包按 requestId(=path) 落到缓存；这里只订阅一次，避免重复渲染。
  const dataUrl = cached ?? null;
  if (!isImage || !dataUrl) return null;

  return (
    <img
      className={styles.toolThumbnail}
      src={dataUrl}
      alt={path}
      title={path}
      onError={() => setThumbnail(path, null)}
    />
  );
}
