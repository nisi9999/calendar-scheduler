// 月・週・日の表示で、どの日からどの日までを出すかの計算です。
import { addDays, jstDate } from './time.js';

const daysBetween = (from, to) => Math.round((jstDate(to) - jstDate(from)) / 86400000);
const firstOfMonth = (ymd) => `${ymd.slice(0, 7)}-01`;
// 月曜を0とした曜日です。日付だけの計算なので、UTCで読んで端末の時差の影響を避けます。
const weekday = (ymd) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;

/** date を含む表示の範囲を { from, days } で返します。 */
export function rangeOf(mode, date, today) {
  if (mode === 'day') return { from: date, days: 1 };
  if (mode === 'week') return { from: addDays(today, Math.floor(daysBetween(today, date) / 7) * 7), days: 7 };
  const first = firstOfMonth(date);
  const from = addDays(first, -weekday(first));
  const next = firstOfMonth(addDays(first, 31));
  return { from, days: Math.ceil(daysBetween(from, next) / 7) * 7 };
}

/** 前（-1）や次（1）へ動いた先の日付を返します。今月に戻ったときは今日にします。 */
export function stepDate(mode, date, direction, today) {
  if (mode !== 'month') return addDays(date, direction * (mode === 'week' ? 7 : 1));
  const first = firstOfMonth(date);
  const moved = firstOfMonth(addDays(first, direction > 0 ? 31 : -1));
  return moved === firstOfMonth(today) ? today : moved;
}

/** start から length 日分の中に、range がすべて収まっているかどうかです。 */
export function covers(start, length, range) {
  const offset = daysBetween(start, range.from);
  return offset >= 0 && offset + range.days <= length;
}
