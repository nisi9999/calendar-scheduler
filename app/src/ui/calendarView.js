// 広い画面で使うカレンダーです。月・週・日を切り替えて、過去や先の予定も見られます。
import { h } from './dom.js';
import { formatDayHeader } from './format.js';
import { showError } from './notice.js';
import { openEventForm } from './eventForm.js';
import { whenDragEnds } from './dragTodo.js';
import { enableSwipe } from './swipePages.js';
import { HOUR_HEIGHT, renderTimeGrid } from './timeGrid.js';
import { renderMonthGrid } from './monthGrid.js';
import { data, eventsIn, loadRange, reloadRange } from '../data.js';
import { covers, rangeOf, stepDate } from '../logic/calendarRange.js';
import { nextHourOn } from '../logic/eventBody.js';
import { jstDate, toYmd, toHm, addDays } from '../logic/time.js';

const MODE_KEY = 'cs.calendarMode';
const MODES = [['month', '月'], ['week', '週'], ['day', '日']];
const savedMode = localStorage.getItem(MODE_KEY);

// 読み込み直しや画面の切り替えで、見ていた場所が動かないように覚えておきます。
// date が null の間は「今日」として扱い、日付が変わってもついていきます。
export const newCalendarState = (mode) => ({ mode, date: null, top: 8 * HOUR_HEIGHT - 8 });
const mainState = newCalendarState(MODES.some(([mode]) => mode === savedMode) ? savedMode : 'week');
// 予定を左右の両方に出すことはないので、出ているカレンダーはいつも1つです。
let shown = null; // { root, range, state }

const todayYmd = () => toYmd(new Date());

/** 次に描くとき、その日時が見える位置にします。 */
export function focusCalendar(date) {
  const state = shown?.root.isConnected ? shown.state : mainState;
  const [hour] = toHm(date).split(':').map(Number);
  state.date = toYmd(date);
  state.top = Math.max(0, hour - 1) * HOUR_HEIGHT;
}

/** カレンダーが出ていれば、見ている期間を読み直します。出ていなければ、覚えている古い期間を忘れるだけです。 */
export const reloadShownRange = () => reloadRange(shown?.root.isConnected ? shown.range : null);

/** compact は幅の狭い右側に出すときの形で、月・週・日の切り替えを省きます。 */
export function mountCalendarView(container, { state = mainState, compact = false } = {}) {
  const title = h('span');
  // 日付を押すと、端末の日付選びが開きます。見えない入力欄を日付の上に重ねています。
  const picker = h('input', {
    type: 'date', 'aria-label': '日付を選んで移動',
    onclick: () => { try { picker.showPicker(); } catch { /* 対応していない端末では、押すだけで開きます。 */ } },
    onchange: () => go(picker.value && picker.value !== todayYmd() ? picker.value : null),
  });
  const status = h('span', { class: 'week-status', role: 'status' });
  const go = (date) => { state.date = date; update(); };
  const dateAt = (direction) => (direction ? stepDate(state.mode, state.date ?? todayYmd(), direction, todayYmd()) : state.date);
  const rangeAt = (direction) => rangeOf(state.mode, dateAt(direction) ?? todayYmd(), todayYmd());
  const step = (direction) => go(dateAt(direction));
  /** 「＋」で作る予定の開始です。今日が見えていれば指定せず（次のちょうどの時刻）、見えていなければ見ている日にします。 */
  const newStart = () => {
    const { from, days } = rangeAt(0);
    return state.date && !covers(from, days, { from: todayYmd(), days: 1 }) ? nextHourOn(state.date) : undefined;
  };
  const modeButtons = MODES.map(([mode, label]) => h('button', {
    type: 'button',
    onclick: () => {
      localStorage.setItem(MODE_KEY, mode);
      state.mode = mode;
      update();
    },
  }, label));
  const scroller = h('div', { class: 'week-scroll', onscroll: () => { if (state.mode !== 'month') state.top = scroller.scrollTop; } });
  const frame = h('div', { class: 'week-frame' }, scroller);
  const root = h('div', { class: 'week' },
    h('div', { class: 'week-bar' },
      h('button', { type: 'button', class: 'small', 'aria-label': '前へ', onclick: () => step(-1) }, '‹'),
      h('button', { type: 'button', onclick: () => go(null) }, '今日'),
      h('button', { type: 'button', class: 'small', 'aria-label': '次へ', onclick: () => step(1) }, '›'),
      h('h2', {}, h('span', { class: 'jump' }, title, picker), status),
      !compact && h('div', { class: 'switcher', role: 'group', 'aria-label': 'カレンダーの表示' }, modeButtons),
      h('button', { type: 'button', class: 'primary', 'aria-label': '予定を入れる', onclick: () => openEventForm({ start: newStart() }) }, compact ? '＋' : '＋ 予定')),
    frame);
  container.append(root);
  shown = { root, range: rangeAt(0), state };

  enableSwipe(frame, scroller, {
    makePage(direction) {
      const page = h('div', { class: 'week-scroll', 'aria-hidden': 'true' });
      frame.append(page);
      paint(page, direction);
      return page;
    },
    onTurn: step,
  });

  // 月の表示は、マスの高さに合わせて出す件数を決めるので、高さが変わったら描き直します。
  let height = 0;
  new ResizeObserver(async () => {
    if (scroller.clientHeight === height) return;
    await whenDragEnds();
    if (root.isConnected && state.mode === 'month') draw();
  }).observe(scroller);

  function draw() {
    height = scroller.clientHeight;
    paint(scroller, 0);
  }

  /** 今のページ（0）か、隣のページ（-1 か 1）の中身を page に描きます。 */
  function paint(page, direction) {
    const today = todayYmd();
    const range = rangeAt(direction);
    // 読み込みが終わるまでは、手元にある分だけを先に見せます。
    const events = eventsIn(range) ?? data.events ?? [];
    const top = state.top;
    page.style.setProperty('--days', range.days);
    page.replaceChildren(...(state.mode === 'month'
      ? [renderMonthGrid(range, events, { today, month: (dateAt(direction) ?? today).slice(0, 7), height, onPickDay })]
      : renderTimeGrid(range, events, today)));
    page.scrollTop = state.mode === 'month' ? 0 : top;
  }

  /** 月の表示で日付を押したら、その日を開きます。次に開くときの表示は月のままにします。 */
  function onPickDay(ymd) {
    state.mode = 'day';
    go(ymd);
  }

  function update() {
    const range = rangeAt(0);
    shown = { root, range, state };
    title.textContent = titleOf(range, state);
    if (document.activeElement !== picker) picker.value = state.date ?? todayYmd();
    modeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(MODES[i][0] === state.mode)));
    const isReady = eventsIn(range) !== null;
    status.textContent = isReady ? '' : '読み込んでいます…';
    draw();
    if (!isReady) load(range);
    // めくったときにすぐ予定が見えるよう、前後も読んでおきます。失敗しても、開いたときに読み直します。
    else for (const direction of [-1, 1]) loadRange(rangeAt(direction)).catch(() => {});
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

function titleOf({ from, days }, state) {
  if (state.mode === 'month') {
    const [year, month] = (state.date ?? todayYmd()).split('-').map(Number);
    return `${year}年${month}月`;
  }
  const first = formatDayHeader(jstDate(from));
  return days === 1 ? first : `${first}〜${formatDayHeader(jstDate(addDays(from, days - 1)))}`;
}
