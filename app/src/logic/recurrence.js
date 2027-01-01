import { jstDate } from './time.js';

/**
 * 繰り返しの設定を、Googleカレンダーが受け取る形式（RRULE）の文字列にします。
 * いつまでも続く予定を誤って作らないよう、終わりの日（until）か回数（count）を必須にしています。
 */
export function buildRRule({ freq, byDay, until, count, allDay = false }) {
  const parts = [`FREQ=${freq}`];
  if (byDay?.length) parts.push(`BYDAY=${byDay.join(',')}`);
  if (until) parts.push(`UNTIL=${formatUntil(until, allDay)}`);
  else if (count) parts.push(`COUNT=${count}`);
  else throw new Error('繰り返しの終わり（日付か回数）を指定してください');
  return `RRULE:${parts.join(';')}`;
}

/** 終日予定は日付だけ、時刻つきの予定は「日本時間23:59:59」をUTCに直して指定する決まりです。 */
function formatUntil(ymd, allDay) {
  if (allDay) return ymd.replaceAll('-', '');
  const endOfDay = new Date(jstDate(ymd).getTime() + (24 * 60 * 60 - 1) * 1000);
  return endOfDay.toISOString().replace(/[-:]|\.\d+/g, '');
}
