// 画面に出す日付・時刻の文字列を作ります。端末の設定にかかわらず日本時間・24時間表記です。
import { toRange, jstDate, addDays } from '../logic/time.js';

const formatter = (options) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...options });
const dayFormat = formatter({ month: 'numeric', day: 'numeric', weekday: 'short' });
const timeFormat = formatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 例: 1/4(月) */
export function formatDayHeader(date) {
  const part = Object.fromEntries(dayFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${part.month}/${part.day}(${part.weekday})`;
}

/** 例: 19:30 */
export function formatTime(date) {
  return timeFormat.format(date);
}

/** ymd の日に見えている部分の時間を書きます。日をまたぐ予定は「19:30〜」「〜00:30」のようになります。 */
export function formatEventTime(event, ymd) {
  const { start, end } = toRange(event);
  const dayStart = jstDate(ymd);
  const nextDay = jstDate(addDays(ymd, 1));
  const startsBefore = start < dayStart;
  const endsAfter = end > nextDay;
  if (event.start.date || (startsBefore && end >= nextDay)) return '終日';
  if (startsBefore) return `〜${formatTime(end)}`;
  if (endsAfter) return `${formatTime(start)}〜`;
  return `${formatTime(start)}–${end.getTime() === nextDay.getTime() ? '24:00' : formatTime(end)}`;
}
