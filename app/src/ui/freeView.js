// 空き時間タブです。期間と長さを選ぶと、空いている枠が並びます。
import { h, field, select } from './dom.js';
import { formatDayHeader, formatTime } from './format.js';
import { errorContent } from './notice.js';
import { openEventForm } from './eventForm.js';
import { getSettings } from '../settings.js';
import { listEvents } from '../google/calendar.js';
import { findFreeSlots } from '../logic/freeSlots.js';
import { weekRange, roundUp } from '../logic/period.js';
import { toYmd, jstDate, addDays } from '../logic/time.js';

const MAX_DAYS = 62;
// 別のタブに移って戻ったときも、選んだ条件を覚えておきます。
const choice = { period: 'this', durationMin: 60, from: '', to: '' };

export function mountFreeView(container) {
  const today = toYmd(new Date());
  if (!choice.from || choice.from < today) Object.assign(choice, { from: today, to: addDays(today, 6) });

  const results = h('div', { 'aria-live': 'polite' });
  const period = select([['this', '今週'], ['next', '来週'], ['custom', '日付を指定']], choice.period, {
    onchange: () => { choice.period = period.value; search(); },
  });
  const duration = select([[30, '30分'], [60, '1時間'], [120, '2時間']], choice.durationMin, {
    onchange: () => { choice.durationMin = Number(duration.value); search(); },
  });
  const from = h('input', { type: 'date', value: choice.from, 'aria-label': 'いつから', onchange: () => { choice.from = from.value; search(); } });
  const to = h('input', { type: 'date', value: choice.to, 'aria-label': 'いつまで', onchange: () => { choice.to = to.value; search(); } });
  const dates = h('div', { class: 'pair even' }, from, to);
  container.append(
    h('div', { class: 'pair even' }, field('期間', period), field('長さ', duration)),
    dates, results);

  // 条件を続けて変えたとき、古い検索の結果が後から上書きしないよう番号で見分けます。
  let latest = 0;
  async function search() {
    latest += 1;
    const number = latest;
    dates.hidden = choice.period !== 'custom';
    const range = choice.period === 'custom' ? { from: choice.from, to: choice.to } : weekRange(choice.period, toYmd(new Date()));
    const problem = checkRange(range);
    if (problem) {
      results.replaceChildren(h('p', { class: 'empty' }, problem));
      return;
    }
    results.replaceChildren(h('p', { class: 'empty' }, '探しています…'));
    try {
      const events = await listEvents(jstDate(range.from), jstDate(addDays(range.to, 1)));
      if (number !== latest) return;
      const slots = findFreeSlots(events, { ...range, durationMin: choice.durationMin, ...getSettings() }, roundUp(new Date()));
      results.replaceChildren(...renderSlots(slots));
    } catch (error) {
      if (number === latest) results.replaceChildren(h('div', { class: 'form-error' }, ...errorContent(error)));
    }
  }
  return { update: search };
}

function checkRange({ from, to }) {
  if (!from || !to) return '日付を入れてください';
  if (to < from) return '「いつまで」は「いつから」以降の日付にしてください';
  if (to > addDays(from, MAX_DAYS)) return '期間は2か月以内にしてください';
  return null;
}

function renderSlots(slots) {
  const { dayStart, dayEnd } = getSettings();
  const note = h('p', { class: 'hint' }, `${dayStart}〜${dayEnd} の間で探しています（設定で変えられます）`);
  if (!slots.length) return [h('p', { class: 'empty' }, '空いている時間が見つかりませんでした。'), note];
  const days = new Map();
  for (const slot of slots) {
    const ymd = toYmd(slot.start);
    days.set(ymd, [...(days.get(ymd) ?? []), slot]);
  }
  return [...[...days].map(([ymd, list]) => h('section', { class: 'day' },
    h('h2', {}, formatDayHeader(jstDate(ymd))),
    h('ul', { class: 'rows' }, list.map((slot) => h('li', {}, renderSlot(slot)))))), note];
}

function renderSlot({ start, end }) {
  const minutes = Math.round((end - start) / 60000);
  const length = [Math.floor(minutes / 60) && `${Math.floor(minutes / 60)}時間`, minutes % 60 && `${minutes % 60}分`].filter(Boolean).join('');
  // 枠が長くても、予定は選んだ長さの分だけを入れます。
  const open = () => openEventForm({ start, end: new Date(start.getTime() + choice.durationMin * 60000) });
  return h('button', { type: 'button', class: 'event slot', onclick: open },
    h('span', { class: 'name' }, `${formatTime(start)}–${formatTime(end)}`),
    h('span', { class: 'sub' }, `${length}空き`),
    h('span', { class: 'plus', 'aria-hidden': 'true' }, '＋'));
}
