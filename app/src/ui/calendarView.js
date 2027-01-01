// 広い画面で使うカレンダーです。月・週・日を切り替えて、過去や先の予定も見られます。
import { h } from './dom.js';
import { formatDayHeader } from './format.js';
import { showError } from './notice.js';
import { openEventForm } from './eventForm.js';
import { whenDragEnds } from './dragTodo.js';
import { HOUR_HEIGHT, renderTimeGrid } from './timeGrid.js';
import { renderMonthGrid } from './monthGrid.js';
import { data, eventsIn, loadRange, reloadRange } from '../data.js';
import { rangeOf, stepDate } from '../logic/calendarRange.js';
import { jstDate, toYmd, toHm, addDays } from '../logic/time.js';

const MODE_KEY = 'cs.calendarMode';
const MODES = [['month', '月'], ['week', '週'], ['day', '日']];
const savedMode = localStorage.getItem(MODE_KEY);

// 読み込み直しや画面の切り替えで、見ていた場所が動かないように覚えておきます。
// date が null の間は「今日」として扱い、日付が変わってもついていきます。
const state = {
  mode: MODES.some(([mode]) => mode === savedMode) ? savedMode : 'week',
  date: null,
  top: 8 * HOUR_HEIGHT - 8,
};
let shown = null; // { root, range } 今出ているカレンダー

const todayYmd = () => toYmd(new Date());
const currentRange = () => rangeOf(state.mode, state.date ?? todayYmd(), todayYmd());

/** 次に描くとき、その日時が見える位置にします。 */
export function focusCalendar(date) {
  const [hour] = toHm(date).split(':').map(Number);
  state.date = toYmd(date);
  state.top = Math.max(0, hour - 1) * HOUR_HEIGHT;
}

/** カレンダーが出ていれば、見ている期間を読み直します。出ていなければ、覚えている古い期間を忘れるだけです。 */
export const reloadShownRange = () => reloadRange(shown?.root.isConnected ? shown.range : null);

export function mountCalendarView(container) {
  const title = h('span');
  const status = h('span', { class: 'week-status', role: 'status' });
  const go = (date) => { state.date = date; update(); };
  const step = (direction) => go(stepDate(state.mode, state.date ?? todayYmd(), direction, todayYmd()));
  const modeButtons = MODES.map(([mode, label]) => h('button', {
    type: 'button',
    onclick: () => {
      localStorage.setItem(MODE_KEY, mode);
      state.mode = mode;
      update();
    },
  }, label));
  const scroller = h('div', { class: 'week-scroll', onscroll: () => { if (state.mode !== 'month') state.top = scroller.scrollTop; } });
  const root = h('div', { class: 'week' },
    h('div', { class: 'week-bar' },
      h('button', { type: 'button', class: 'small', 'aria-label': '前へ', onclick: () => step(-1) }, '‹'),
      h('button', { type: 'button', onclick: () => go(null) }, '今日'),
      h('button', { type: 'button', class: 'small', 'aria-label': '次へ', onclick: () => step(1) }, '›'),
      h('h2', {}, title, status),
      h('div', { class: 'switcher', role: 'group', 'aria-label': 'カレンダーの表示' }, modeButtons),
      h('button', { type: 'button', class: 'primary', 'aria-label': '予定を入れる', onclick: () => openEventForm() }, '＋ 予定')),
    scroller);
  container.append(root);

  // 月の表示は、マスの高さに合わせて出す件数を決めるので、高さが変わったら描き直します。
  let height = 0;
  new ResizeObserver(async () => {
    if (scroller.clientHeight === height) return;
    await whenDragEnds();
    if (root.isConnected && state.mode === 'month') draw();
  }).observe(scroller);

  function draw() {
    const today = todayYmd();
    const range = currentRange();
    // 読み込みが終わるまでは、手元にある分だけを先に見せます。
    const events = eventsIn(range) ?? data.events ?? [];
    const top = state.top;
    height = scroller.clientHeight;
    scroller.style.setProperty('--days', range.days);
    scroller.replaceChildren(...(state.mode === 'month'
      ? [renderMonthGrid(range, events, { today, month: (state.date ?? today).slice(0, 7), height, onPickDay })]
      : renderTimeGrid(range, events, today)));
    scroller.scrollTop = state.mode === 'month' ? 0 : top;
  }

  /** 月の表示で日付を押したら、その日を開きます。次に開くときの表示は月のままにします。 */
  function onPickDay(ymd) {
    state.mode = 'day';
    go(ymd);
  }

  function update() {
    const range = currentRange();
    shown = { root, range };
    title.textContent = titleOf(range);
    modeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(MODES[i][0] === state.mode)));
    const isReady = eventsIn(range) !== null;
    status.textContent = isReady ? '' : '読み込んでいます…';
    draw();
    if (!isReady) load(range);
  }

  async function load(range) {
    const isCurrent = () => root.isConnected && shown.range === range;
    try {
      await loadRange(range);
      await whenDragEnds();
      if (isCurrent() && eventsIn(range)) update();
    } catch (error) {
      if (!isCurrent()) return;
      status.textContent = '読み込めていません';
      showError(error);
    }
  }
  return { update };
}

function titleOf({ from, days }) {
  if (state.mode === 'month') {
    const [year, month] = (state.date ?? todayYmd()).split('-').map(Number);
    return `${year}年${month}月`;
  }
  const first = formatDayHeader(jstDate(from));
  return days === 1 ? first : `${first}〜${formatDayHeader(jstDate(addDays(from, days - 1)))}`;
}
