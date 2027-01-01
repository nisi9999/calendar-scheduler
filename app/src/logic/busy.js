/**
 * その時間が「埋まっている」予定かどうかを返します。
 * 「予定なし（空き）」に設定された予定や、取り消された予定は埋まっていない扱いです。
 */
export function isBusy(event) {
  return event.transparency !== 'transparent' && event.status !== 'cancelled';
}
