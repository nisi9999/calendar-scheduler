import { jstDate, addDays } from './time.js';

/**
 * 繰り返しの設定を、Googleカレンダーが受け取る形式（RRULE）の文字列にします。
 * いつまでも続く予定を誤って作らないよう、終わりの日（until）か回数（count）を必須にしています。
 * もともと終わりの無い予定を直すときだけ、forever を付けて「ずっと続く」ことを明示します。
 */
export function buildRRule({ freq, byDay, until, count, forever = false, allDay = false }) {
  const parts = [`FREQ=${freq}`];
  if (byDay?.length) parts.push(`BYDAY=${byDay.join(',')}`);
  if (until) parts.push(`UNTIL=${formatUntil(until, allDay)}`);
  else if (count) parts.push(`COUNT=${count}`);
  else if (!forever) throw new Error('繰り返しの終わり（日付か回数）を指定してください');
  return `RRULE:${parts.join(';')}`;
}

/** 終日予定は日付だけ、時刻つきの予定は「日本時間23:59:59」をUTCに直して指定する決まりです。 */
export function formatUntil(ymd, allDay) {
  if (allDay) return ymd.replaceAll('-', '');
  const endOfDay = new Date(jstDate(ymd).getTime() + (24 * 60 * 60 - 1) * 1000);
  return endOfDay.toISOString().replace(/[-:]|\.\d+/g, '');
}

/** 曜日の記号です。日曜始まりで、Date の getUTCDay() の番号と対応しています。 */
export const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** 日付（YYYY-MM-DD）の曜日の記号を返します。 */
export const weekdayOf = (ymd) => WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()];

/**
 * 繰り返しで予定が入る日付を並べます。重なりの確認に使います。
 * 長く続く予定で計算や通信が増えすぎないよう、開始から limitDays 日で打ち切ります。
 */
export function expandDates({ freq, byDay, until, count }, startYmd, limitDays = 366) {
  const matches = (ymd) => {
    if (freq === 'WEEKLY') return (byDay?.length ? byDay : [weekdayOf(startYmd)]).includes(weekdayOf(ymd));
    if (freq === 'MONTHLY') return ymd.slice(8) === startYmd.slice(8);
    return true;
  };
  const dates = [];
  for (let i = 0; i < limitDays; i += 1) {
    const ymd = addDays(startYmd, i);
    if (until ? ymd > until : dates.length >= count) break;
    if (matches(ymd)) dates.push(ymd);
  }
  return dates;
}
