// 週と日の表示で、予定を動かしたり伸び縮みさせたりする操作です。
// 指では長押しで予定を選び、そのまま動かすか、出てきた2つの丸をつまみます。マウスでは、そのままつかめます。
import { h } from './dom.js';
import { holdUpdates } from './dragTodo.js';
import { notifySaved, saveChanges } from './eventSave.js';
import { showError, showNotice } from './notice.js';
import { formatTime } from './format.js';
import { HOUR_HEIGHT } from './timeGrid.js';
import { eventToValues, defaultValues } from '../logic/eventBody.js';
import { clipToDay, dragTimes } from '../logic/eventDrag.js';
import { toRange, jstDate, addDays } from '../logic/time.js';

const LONG_PRESS_MS = 400;
const SLOP = 8; // 長押しを待つ間に、これ以上動いたらスクロールやページめくりとみなします。
const EDGE = 48;
const SCROLL_STEP = 8;
const GRAB_EDGE = 7; // マウスで、上下の端をつかんだとみなす幅です。

let picked = null; // 選んでいる予定のid。描き直しても選んだままにします。
let gesture = null; // 指かマウスで触れている間の記録
let saving = false;
let ignoreClickUntil = 0;

const unpick = () => {
  picked = null;
  document.querySelectorAll('.week-handle').forEach((handle) => handle.remove());
  document.querySelectorAll('.week-event.picked').forEach((chip) => chip.classList.remove('picked'));
};

// ドラッグを終えた場所が、押されたことにならないようにします。すぐに出る確認画面のボタンは除きます。
document.addEventListener('click', (e) => {
  if (performance.now() < ignoreClickUntil && !e.target.closest('dialog')) { e.stopPropagation(); e.preventDefault(); }
}, true);
// 選んでいる予定の外を押したら、選ぶのをやめます。そのとき空き枠を押していても、新しい予定は作りません。
document.addEventListener('pointerdown', (e) => {
  if (!picked || e.target.closest('.week-event.picked, .week-handle, dialog')) return;
  unpick();
  if (e.target.matches('.week-day')) addEventListener('pointerup', () => { ignoreClickUntil = performance.now() + 400; }, { once: true });
}, true);

/** マス目の予定を、ドラッグできるようにします。top と height は、マス目の中での位置（px）です。 */
export function enableEventDrag(column, chip, event, { top, height }) {
  const ymd = column.dataset.ymd;
  const range = toRange(event);
  const handles = () => [
    range.start >= jstDate(ymd) && handle('start', top),
    range.end <= jstDate(addDays(ymd, 1)) && handle('end', top + height),
  ].filter(Boolean);

  function handle(mode, y) {
    const element = h('span', { class: `week-handle ${mode}`, 'aria-hidden': 'true', onpointerdown: (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.stopPropagation(); // ページめくりを始めさせません。
      press(e, mode);
      begin();
    } });
    Object.assign(element.style, { top: `${y}px`, left: chip.style.left, width: chip.style.width });
    return element;
  }

  function pick() {
    unpick();
    picked = event.id;
    chip.classList.add('picked');
    column.append(...handles());
  }

  function press(e, mode) {
    if (gesture || saving) return;
    const box = column.getBoundingClientRect();
    gesture = {
      id: e.pointerId, mode, event, range, chip, column, ymd, active: false,
      x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, grabbed: minutesAt(e.clientY, box), times: range,
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', cancel, true);
    addEventListener('keydown', cancelByKey, true);
  }

  chip.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    const isPicked = picked === event.id;
    if (isPicked) e.stopPropagation();
    press(e, e.pointerType === 'mouse' ? edgeAt(e) : 'move');
    if (!gesture || e.pointerType === 'mouse' || isPicked) return;
    gesture.timer = setTimeout(() => { pick(); begin(); }, LONG_PRESS_MS);
  });
  // 長押しのあとは、指を動かしても画面が縦に送られないようにします。
  chip.addEventListener('touchmove', (e) => { if (gesture?.active) e.preventDefault(); }, { passive: false });
  chip.addEventListener('contextmenu', (e) => { if (gesture?.active || picked === event.id) e.preventDefault(); });
  chip.addEventListener('mousemove', (e) => { chip.style.cursor = edgeAt(e) === 'move' ? '' : 'ns-resize'; });

  /** マウスでつかんだ場所が、上下の端か真ん中かを調べます。 */
  function edgeAt(e) {
    const box = chip.getBoundingClientRect();
    if (range.end <= jstDate(addDays(ymd, 1)) && box.bottom - e.clientY < GRAB_EDGE) return 'end';
    if (range.start >= jstDate(ymd) && e.clientY - box.top < GRAB_EDGE && box.height > GRAB_EDGE * 4) return 'start';
    return 'move';
  }

  if (picked === event.id) {
    chip.classList.add('picked');
    column.append(...handles());
  }
}

const minutesAt = (y, box) => ((y - box.top) / HOUR_HEIGHT) * 60;

/** 動かし始めます。途中で予定を描き直されないよう、終わるまで待ってもらいます。 */
function begin() {
  if (!gesture || gesture.active) return;
  clearTimeout(gesture.timer);
  const scroller = gesture.column.closest('.week-scroll');
  Object.assign(gesture, {
    active: true, scroller, release: holdUpdates(),
    columns: [...scroller.querySelectorAll('.week-day')],
    preview: h('div', { class: 'week-drop event-drop' }),
  });
  gesture.chip.classList.add('dragging');
  tick();
}

function move(e) {
  if (e.pointerId !== gesture?.id) return;
  Object.assign(gesture, { x: e.clientX, y: e.clientY });
  const distance = Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY);
  if (!gesture.active) {
    const isReady = e.pointerType === 'mouse' || picked === gesture.event.id;
    if (distance > (isReady ? 4 : SLOP)) {
      if (!isReady) { stop(); return; }
      begin();
    }
  }
  if (gesture?.active) {
    if (distance > 4) gesture.moved = true;
    e.stopPropagation(); // ページめくりには渡しません。
  }
}

function tick() {
  const { scroller, y } = gesture;
  const box = scroller.getBoundingClientRect();
  if (gesture.moved) {
    if (y > box.bottom - EDGE) scroller.scrollTop += SCROLL_STEP;
    else if (y < box.top + scroller.querySelector('.week-head').offsetHeight + EDGE / 2) scroller.scrollTop -= SCROLL_STEP;
  }
  locate();
  gesture.frame = requestAnimationFrame(tick);
}

/** 指のある場所から新しい時刻を計算し、入る場所を見せます。 */
function locate() {
  const { mode, event, range, columns, preview, ymd, x, y, grabbed } = gesture;
  // 伸び縮みは縦だけの操作なので、指が隣の日にずれても元の日のまま計算します。
  const column = (mode === 'move' && columns.find((each) => { const box = each.getBoundingClientRect(); return x >= box.left && x < box.right; })) || gesture.at || gesture.column;
  gesture.at = column;
  const day = column.dataset.ymd;
  const passed = (jstDate(day) - jstDate(ymd)) / 60000;
  const minutes = gesture.moved ? passed + minutesAt(y, column.getBoundingClientRect()) - grabbed : 0;
  gesture.times = gesture.moved ? dragTimes(mode, range, minutes, day, ymd) : range;
  const { from, to } = clipToDay(gesture.times, day);
  preview.style.top = `${(from / 60) * HOUR_HEIGHT}px`;
  preview.style.height = `${Math.max(20, ((to - from) / 60) * HOUR_HEIGHT)}px`;
  preview.replaceChildren(h('span', {}, event.summary || '（タイトルなし）'), `${formatTime(gesture.times.start)}–${formatTime(gesture.times.end)}`);
  if (preview.parentNode !== column) column.append(preview);
}

function up(e) {
  if (e.pointerId !== gesture?.id) return;
  if (!gesture.active) { stop(); return; }
  move(e);
  locate();
  ignoreClickUntil = performance.now() + 400;
  const { event, range, times, preview, chip } = gesture;
  const changed = times.start - range.start || times.end - range.end;
  if (!changed) { stop(); return; }
  stop({ keepPreview: true });
  save(event, times).finally(() => { preview.remove(); chip.classList.remove('dragging'); });
}

function cancel(e) { if (e.pointerId === gesture?.id) stop(); }
function cancelByKey(e) { if (e.key === 'Escape') { stop(); unpick(); } }

function stop({ keepPreview = false } = {}) {
  const { timer, frame, release, preview, chip } = gesture;
  gesture = null;
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  removeEventListener('pointermove', move, true);
  removeEventListener('pointerup', up, true);
  removeEventListener('pointercancel', cancel, true);
  removeEventListener('keydown', cancelByKey, true);
  if (!keepPreview) {
    preview?.remove();
    chip.classList.remove('dragging');
  }
  release?.();
}

/** 動かしたあとの時刻を保存します。繰り返しの範囲や重なりは、変更画面と同じように確かめます。 */
async function save(event, times) {
  const { startDate, startTime, endDate, endTime } = defaultValues(times);
  saving = true;
  try {
    showNotice();
    if (await saveChanges(event, { ...eventToValues(event), startDate, startTime, endDate, endTime }, 'やめる')) await notifySaved();
  } catch (error) {
    showError(error);
  } finally {
    saving = false;
  }
}
