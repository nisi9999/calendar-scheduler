// メモの写真に関する計算です。
const MAX_SIDE = 2000;

/** 写真の大きさを、文字が読める範囲で小さくします。 */
export function fitSize(width, height) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** メモの最後に、行を分けて文字を足します。 */
export function appendText(text, added) {
  const lines = added.replace(/^\n+/, '').trimEnd();
  if (!lines) return text;
  return text && !text.endsWith('\n') ? `${text}\n${lines}` : text + lines;
}
