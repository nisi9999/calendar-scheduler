import { toRange } from './time.js';
import { isBusy } from './busy.js';

// 終了と開始がちょうど同じ時刻で接しているだけなら、重なりとはみなしません。
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

/** 時間が重なっている「埋まり予定」のidを集めて返します。 */
export function findOverlaps(events) {
  const busy = events.filter(isBusy).map((event) => ({ id: event.id, ...toRange(event) }));
  const ids = new Set();
  busy.forEach((a, i) => {
    for (const b of busy.slice(i + 1)) {
      // 同じ予定が複数のカレンダーに載っている場合は、自分自身との重なりなので無視します。
      if (a.id !== b.id && overlaps(a, b)) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  });
  return ids;
}

/** これから入れる予定（candidate）と時間が重なる「埋まり予定」を返します。 */
export function conflictsWith(candidate, events) {
  return events.filter((event) => isBusy(event) && overlaps(candidate, toRange(event)));
}
