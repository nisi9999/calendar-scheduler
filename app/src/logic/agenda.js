import { toRange, jstDate, addDays } from './time.js';

/**
 * 予定を日ごとに分けます。日付をまたぐ予定は、かかっているすべての日に入ります。
 * 戻り値は from から days 日分の [{ ymd, events }] です。
 */
export function groupByDay(events, from, days) {
  return Array.from({ length: days }, (_, i) => {
    const ymd = addDays(from, i);
    const dayStart = jstDate(ymd);
    const dayEnd = jstDate(addDays(ymd, 1));
    return {
      ymd,
      events: events.filter((event) => {
        const { start, end } = toRange(event);
        // 「start >= dayStart」は、長さ0の予定も始まる日に表示するための条件です。
        return start < dayEnd && (end > dayStart || start >= dayStart);
      }),
    };
  });
}
