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

/** 日本時間の日付（YYYY-MM-DD）と時刻（HH:MM）から、その時点を表す Date を作ります。 */
export function jstDate(ymd, hm = '00:00') {
  return new Date(`${ymd}T${hm}:00+09:00`);
}

// 9時間進めてからUTCとして読むと、日本時間の年月日・時刻がそのまま得られます。
const toJstIso = (date) => new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString();

/** Date を日本時間の日付（YYYY-MM-DD）にします。 */
export function toYmd(date) {
  return toJstIso(date).slice(0, 10);
}

/** Date を日本時間の時刻（HH:MM）にします。 */
export function toHm(date) {
  return toJstIso(date).slice(11, 16);
}

/** 日付（YYYY-MM-DD）に日数を足します。マイナスも指定できます。 */
export function addDays(ymd, days) {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
