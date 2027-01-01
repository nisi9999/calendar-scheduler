// 月の表示です。1日ごとのマスに、予定の名前を並べます。
import { h } from './dom.js';
import { formatDayHeader, formatTime } from './format.js';
import { openEvent } from './eventsView.js';
import { chipClass, nameOf } from './timeGrid.js';
import { groupByDay } from '../logic/agenda.js';
import { findOverlaps } from '../logic/overlap.js';
import { jstDate, toRange, toYmd } from '../logic/time.js';

// styles.css の .month と同じ寸法です。
const HEAD_HEIGHT = 30;
const MIN_ROW = 88;
const DATE_HEIGHT = 33;
const LINE_HEIGHT = 24;

export function renderMonthGrid(range, events, { today, month, height, onPickDay }) {
  const overlaps = findOverlaps(events);
  const row = Math.max(MIN_ROW, (height - HEAD_HEIGHT) / (range.days / 7));
  const room = Math.floor((row - DATE_HEIGHT) / LINE_HEIGHT);
  return h('div', { class: 'month' },
    ['月', '火', '水', '木', '金', '土', '日'].map((label) => h('span', { class: 'month-weekday' }, label)),
    groupByDay(events, range.from, range.days).map(({ ymd, events: list }) => {
      // 入りきらないときは、最後の1行を「ほか○件」に使います。
      const visible = list.length > room ? list.slice(0, room - 1) : list;
      const pick = () => onPickDay(ymd);
      const cell = h('div', {
        class: ymd.startsWith(month) ? 'month-day' : 'month-day outside',
        'data-ymd': ymd,
        onclick: (e) => { if (e.target === cell) pick(); },
      },
      h('button', { type: 'button', class: ymd === today ? 'month-date is-today' : 'month-date', 'aria-label': `${formatDayHeader(jstDate(ymd))}を開く`, onclick: pick }, String(Number(ymd.slice(8)))),
      visible.map((event) => h('button', { type: 'button', class: `${chipClass(event)} month-event`, onclick: () => openEvent(event) },
        startsOn(event, ymd) && `${formatTime(toRange(event).start)} `, nameOf(event, overlaps))),
      list.length > visible.length && h('button', { type: 'button', class: 'month-more', onclick: pick }, `ほか${list.length - visible.length}件`));
      return cell;
    }));
}

/** 時刻つきの予定が、その日に始まるかどうかです。 */
const startsOn = (event, ymd) => !event.start.date && toYmd(toRange(event).start) === ymd;
