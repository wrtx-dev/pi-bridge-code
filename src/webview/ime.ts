/**
 * 输入法（IME）合成态判定（T137）。
 *
 * 中文/日文输入法在候选上屏时也会触发 Enter / ↑↓ / Esc 的 keydown；
 * 这些按键属于 IME，业务逻辑（发送、补全、提交、取消）必须让路。
 */
export function isImeComposing(event: { nativeEvent: { isComposing?: boolean }; keyCode: number }): boolean {
  return event.nativeEvent.isComposing === true || event.keyCode === 229;
}
