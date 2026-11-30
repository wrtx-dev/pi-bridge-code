/**
 * 语言 hook：组件不直接读 locale，统一走这里，保证改语言时全量重渲染。
 */
import { useCallback } from "react";
import { t, type MessageKey } from "../shared/i18n";
import { useAppStore } from "./state/store";

export type TFn = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function useT(): TFn {
  const locale = useAppStore((store) => store.state.locale);
  return useCallback<TFn>((key, vars) => t(locale, key, vars), [locale]);
}
