// 日時の計算をまとめたファイルです。
// 端末のタイムゾーンに左右されないよう、必ず日本時間（+09:00）を明示して計算します。

/**
 * Googleカレンダーの予定を「開始〜終了」の範囲に変換します。
 * 終日予定は日付だけを持つため、日本時間の0:00として扱います。
 * 終日予定の終了日は「最終日の翌日」が入っているので、そのまま0:00にすれば丸一日分になります。
 */
export function toRange(event) {
  return { start: toDate(event.start), end: toDate(event.end) };
}

function toDate({ dateTime, date }) {
  return new Date(dateTime ?? `${date}T00:00:00+09:00`);
}
