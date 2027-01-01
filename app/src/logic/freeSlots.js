import { toRange, jstDate, addDays } from './time.js';
import { isBusy } from './busy.js';

/**
 * 空いている時間帯を探します。
 * 各日の dayStart〜dayEnd から「埋まっている時間」を引き、
 * 残った区間のうち durationMin（分）以上のものを、細切れにせずそのまま返します。
 * now より前の時間は結果に含めません。
 */
export function findFreeSlots(
  events,
  { from, to, durationMin, dayStart = '08:00', dayEnd = '22:00' },
  now = new Date(),
) {
  const busy = events.filter(isBusy).map(toRange).sort((a, b) => a.start - b.start);
  const slots = [];
  const addIfLongEnough = (start, end) => {
    if (end - start >= durationMin * 60 * 1000) slots.push({ start, end });
  };

  for (let day = from; day <= to; day = addDays(day, 1)) {
    const dayEndAt = jstDate(day, dayEnd);
    // cursor は「ここまでは確認済み」の位置です。予定を早い順に見ながら後ろへ進めます。
    let cursor = new Date(Math.max(jstDate(day, dayStart), now));
    for (const { start, end } of busy) {
      if (end <= cursor) continue;
      if (start >= dayEndAt) break;
      addIfLongEnough(cursor, start);
      cursor = end;
    }
    addIfLongEnough(cursor, dayEndAt);
  }
  return slots;
}
