// 週間カレンダー（マス目）のための計算です。
import { toRange, jstDate, addDays } from './time.js';

const MINUTE = 60 * 1000;
const DAY_MINUTES = 24 * 60;

/** その日に見えている部分を、0:00からの分数で返します。見えない日は null です。 */
function visiblePart(event, ymd) {
  const { start, end } = toRange(event);
  const dayStart = jstDate(ymd);
  const from = Math.max(0, (start - dayStart) / MINUTE);
  const to = Math.min(DAY_MINUTES, (end - dayStart) / MINUTE);
  if (from >= DAY_MINUTES || to < 0 || (to <= 0 && start < dayStart)) return null;
  return { from, to };
}

/** 終日の予定や、その日を丸ごと覆う予定かどうかです。 */
const coversDay = (event, part) => Boolean(event.start.date) || (part.from === 0 && part.to === DAY_MINUTES);

/** 1日分の時間つき予定に、横に並べるための列番号（lane）と列数（lanes）を付けます。 */
export function layoutDay(events, ymd) {
  const items = events
    .map((event) => ({ event, ...visiblePart(event, ymd) }))
    .filter((item) => item.from !== undefined && !coversDay(item.event, item))
    .sort((a, b) => a.from - b.from || b.to - a.to);
  let group = [];
  let groupEnd = -1;
  const finish = () => {
    const lanes = Math.max(0, ...group.map((item) => item.lane + 1));
    group.forEach((item) => { item.lanes = lanes; });
    group = [];
  };
  for (const item of items) {
    // 短い予定も文字が読める高さで描くため、30分未満は30分として並べ方を決めます。
    item.drawTo = Math.max(item.to, item.from + 30);
    if (item.from >= groupEnd) finish();
    const used = new Set(group.filter((other) => other.drawTo > item.from).map((other) => other.lane));
    item.lane = 0;
    while (used.has(item.lane)) item.lane += 1;
    group.push(item);
    groupEnd = group.length === 1 ? item.drawTo : Math.max(groupEnd, item.drawTo);
  }
  finish();
  return items;
}

/** 終日の予定を、何列目から何列目まで伸ばすかにまとめます。 */
export function allDayBars(events, from, days) {
  return events.flatMap((event) => {
    const columns = Array.from({ length: days }, (_, i) => i).filter((i) => {
      const part = visiblePart(event, addDays(from, i));
      return part && part.to > 0 && coversDay(event, part);
    });
    return columns.length ? [{ event, first: columns[0], last: columns.at(-1) }] : [];
  });
}

/** マス目の上からの位置（px）を、0:00からの分数（30分単位）に直します。 */
export function slotAt(y, hourHeight) {
  const slot = Math.floor(y / (hourHeight / 2));
  return Math.min(47, Math.max(0, slot)) * 30;
}
