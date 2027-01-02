// 週と日の表示で使う、時間のマス目です。
import { h } from './dom.js';
import { formatDayHeader, formatEventTime } from './format.js';
import { enableEventDrag } from './eventDrag.js';
import { openEventForm } from './eventForm.js';
import { openEvent } from './eventsView.js';
import { selfEmail } from '../data.js';
import { canEdit } from '../logic/editable.js';
import { findOverlaps } from '../logic/overlap.js';
import { layoutDay, allDayBars, slotAt } from '../logic/week.js';
import { jstDate, toHm, addDays } from '../logic/time.js';

export const HOUR_HEIGHT = 52; // styles.css の --hour と同じ値にします。

/** 日付の並び（1日分か7日分）のマス目を作ります。 */
export function renderTimeGrid({ from, days }, events, today) {
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const overlaps = findOverlaps(events);
  return [
    h('div', { class: 'week-head' },
      h('div', { class: 'week-dates' }, h('span'), dates.map((ymd) =>
        h('span', { class: ymd === today ? 'week-date is-today' : 'week-date' }, formatDayHeader(jstDate(ymd))))),
      h('div', { class: 'week-allday' }, h('span', { class: 'week-label' }, '終日'),
        allDayBars(events, from, days).map(({ event, first, last }) => {
          const bar = h('button', { type: 'button', class: chipClass(event), onclick: () => openEvent(event) }, nameOf(event, overlaps));
          bar.style.gridColumn = `${first + 2} / ${last + 3}`;
          return bar;
        }))),
    h('div', { class: 'week-body' },
      h('div', { class: 'week-hours' }, Array.from({ length: 24 }, (_, hour) => h('span', {}, hour ? `${hour}:00` : ''))),
      dates.map((ymd) => renderDay(ymd, events, today, overlaps))),
  ];
}

function renderDay(ymd, events, today, overlaps) {
  const column = h('div', { class: 'week-day', 'data-ymd': ymd, onclick: (e) => {
    if (e.target !== column) return;
    // 押した場所を30分単位に直して、その時刻から1時間の予定を作ります。
    openEventForm({ start: new Date(jstDate(ymd).getTime() + slotAt(e.offsetY, HOUR_HEIGHT) * 60000) });
  } });
  for (const { event, from, drawTo, lane, lanes } of layoutDay(events, ymd)) {
    const chip = h('button', { type: 'button', class: `${chipClass(event)} week-event`, onclick: () => openEvent(event) },
      h('span', { class: 'week-name' }, nameOf(event, overlaps)),
      h('span', { class: 'week-time' }, formatEventTime(event, ymd)));
    const top = (from / 60) * HOUR_HEIGHT;
    const height = ((drawTo - from) / 60) * HOUR_HEIGHT - 2;
    Object.assign(chip.style, {
      top: `${top}px`, height: `${height}px`,
      left: `${(lane / lanes) * 100}%`, width: `calc(${100 / lanes}% - 3px)`,
    });
    column.append(chip);
    if (canEdit(event, selfEmail())) enableEventDrag(column, chip, event, { top, height });
  }
  if (ymd === today) {
    const [hour, minute] = toHm(new Date()).split(':').map(Number);
    const line = h('div', { class: 'week-now' });
    line.style.top = `${(hour + minute / 60) * HOUR_HEIGHT}px`;
    column.append(line);
  }
  return column;
}

export const chipClass = (event) => (event.calendarId === selfEmail() ? 'week-chip' : 'week-chip other');
export const nameOf = (event, overlaps) => `${overlaps.has(event.id) ? '⚠ ' : ''}${event.summary || '（タイトルなし）'}`;
