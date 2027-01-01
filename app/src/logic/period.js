import { addDays } from './time.js';

/** 「今週」は今日から日曜まで、「来週」は次の月曜から日曜までの日付を返します。 */
export function weekRange(which, today) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 日曜が0です。
  const sunday = addDays(today, (7 - weekday) % 7);
  return which === 'this' ? { from: today, to: sunday } : { from: addDays(sunday, 1), to: addDays(sunday, 7) };
}

/** 空き時間が「16:31〜」のような半端な時刻から始まらないよう、15分単位に切り上げます。 */
export function roundUp(date, minutes = 15) {
  const unit = minutes * 60 * 1000;
  return new Date(Math.ceil(date.getTime() / unit) * unit);
}
