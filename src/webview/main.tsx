/**
 * webview 入口：挂载 React 根并引入基础样式。
 * 不在这里做任何数据请求——首帧只是骨架，宿主随后推快照。
 */
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/base.css";

const container = document.getElementById("root");
if (!container) throw new Error("webview 缺少 #root 容器");

createRoot(container).render(<App />);
