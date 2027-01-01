// 週間カレンダーです。7日分の予定を時間のマス目で表示します。
import { h } from './dom.js';
import { formatDayHeader, formatEventTime } from './format.js';
import { openEventForm } from './eventForm.js';
import { openEvent } from './eventsView.js';
import { data, selfEmail, AGENDA_DAYS } from '../data.js';
import { findOverlaps } from '../logic/overlap.js';
import { layoutDay, allDayBars, slotAt } from '../logic/week.js';
import { jstDate, toYmd, toHm, addDays } from '../logic/time.js';

const DAYS = 7;
export const HOUR_HEIGHT = 52; // styles.css の --hour と同じ値にします。
// 読み込み直しやタブの切り替えで、見ていた場所が動かないように覚えておきます。
const position = { page: 0, top: 8 * HOUR_HEIGHT - 8 };

/** 次に描くとき、その日時が見える位置にします。読み込んでいる期間の外なら false です。 */
export function focusWeek(date) {
  const days = Math.round((jstDate(toYmd(date)) - jstDate(toYmd(new Date()))) / 86400000);
  if (days < 0 || days >= AGENDA_DAYS) return false;
  const [hour] = toHm(date).split(':').map(Number);
  Object.assign(position, { page: Math.floor(days / DAYS), top: Math.max(0, hour - 1) * HOUR_HEIGHT });
  return true;
}

export function mountWeekView(container) {
  const title = h('h2');
  const move = (page) => { position.page = page; update(); };
  const prev = h('button', { type: 'button', class: 'small', 'aria-label': '前の7日', onclick: () => move(0) }, '‹');
  const next = h('button', { type: 'button', class: 'small', 'aria-label': '次の7日', onclick: () => move(AGENDA_DAYS / DAYS - 1) }, '›');
  const scroller = h('div', { class: 'week-scroll', onscroll: () => { position.top = scroller.scrollTop; } });
  container.append(h('div', { class: 'week' },
    h('div', { class: 'week-bar' }, prev, next, title,
      h('button', { type: 'button', class: 'primary', onclick: () => openEventForm() }, '＋ 予定を入れる')),
    scroller));

  function update() {
    const today = toYmd(new Date());
    const from = addDays(today, position.page * DAYS);
    prev.disabled = position.page === 0;
    next.disabled = position.page === AGENDA_DAYS / DAYS - 1;
    title.textContent = `${formatDayHeader(jstDate(from))}〜${formatDayHeader(jstDate(addDays(from, DAYS - 1)))}`;
    const top = position.top;
    scroller.replaceChildren(...(data.events ? renderGrid(from, today) : [h('p', { class: 'empty' }, '予定を読み込んでいます…')]));
    scroller.scrollTop = top;
  }
  return { update };
}

function renderGrid(from, today) {
  const dates = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const overlaps = findOverlaps(data.events);
  return [
    h('div', { class: 'week-head' },
      h('div', { class: 'week-dates' }, h('span'), dates.map((ymd) =>
        h('span', { class: ymd === today ? 'week-date is-today' : 'week-date' }, formatDayHeader(jstDate(ymd))))),
      h('div', { class: 'week-allday' }, h('span', { class: 'week-label' }, '終日'),
        allDayBars(data.events, from, DAYS).map(({ event, first, last }) => {
          const bar = h('button', { type: 'button', class: chipClass(event), onclick: () => openEvent(event) }, nameOf(event, overlaps));
          bar.style.gridColumn = `${first + 2} / ${last + 3}`;
          return bar;
        }))),
    h('div', { class: 'week-body' },
      h('div', { class: 'week-hours' }, Array.from({ length: 24 }, (_, hour) => h('span', {}, hour ? `${hour}:00` : ''))),
      dates.map((ymd) => renderDay(ymd, today, overlaps))),
  ];
}

function renderDay(ymd, today, overlaps) {
  const column = h('div', { class: 'week-day', 'data-ymd': ymd, onclick: (e) => {
    if (e.target !== column) return;
    // 押した場所を30分単位に直して、その時刻から1時間の予定を作ります。
    openEventForm({ start: new Date(jstDate(ymd).getTime() + slotAt(e.offsetY, HOUR_HEIGHT) * 60000) });
  } });
  for (const { event, from, drawTo, lane, lanes } of layoutDay(data.events, ymd)) {
    const chip = h('button', { type: 'button', class: `${chipClass(event)} week-event`, onclick: () => openEvent(event) },
      h('span', { class: 'week-name' }, nameOf(event, overlaps)),
      h('span', { class: 'week-time' }, formatEventTime(event, ymd)));
    Object.assign(chip.style, {
      top: `${(from / 60) * HOUR_HEIGHT}px`, height: `${((drawTo - from) / 60) * HOUR_HEIGHT - 2}px`,
      left: `${(lane / lanes) * 100}%`, width: `calc(${100 / lanes}% - 3px)`,
    });
    column.append(chip);
  }
  if (ymd === today) {
    const [hour, minute] = toHm(new Date()).split(':').map(Number);
    const line = h('div', { class: 'week-now' });
    line.style.top = `${(hour + minute / 60) * HOUR_HEIGHT}px`;
    column.append(line);
  }
  return column;
}

const chipClass = (event) => (event.calendarId === selfEmail() ? 'week-chip' : 'week-chip other');
const nameOf = (event, overlaps) => `${overlaps.has(event.id) ? '⚠ ' : ''}${event.summary || '（タイトルなし）'}`;
