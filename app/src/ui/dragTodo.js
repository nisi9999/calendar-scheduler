// To Doの「⠿」をつかんで、カレンダーに落とす操作です。
// 指・Apple Pencil・マウスのどれでも同じように動くよう、ポインターイベントで作っています。
import { h } from './dom.js';
import { HOUR_HEIGHT } from './timeGrid.js';
import { formatTime } from './format.js';
import { slotAt } from '../logic/week.js';
import { jstDate } from '../logic/time.js';

// マス目の上下の端に近づけたとき、自動で送り始める距離と速さです。
const EDGE = 48;
const SCROLL_STEP = 8;

let finished = Promise.resolve();
/** ドラッグ中なら、終わるまで待ちます。途中で一覧を作り直して操作が途切れるのを防ぎます。 */
export const whenDragEnds = () => finished;

/** 指で操作している間、描き直しを待ってもらいます。終わったら、返ってきた関数を呼びます。 */
export function holdUpdates() {
  let release;
  finished = new Promise((resolve) => { release = resolve; });
  return release;
}

/** つかむ部分を作ります。落とした場所を onDrop(todo, { ymd, start }) で伝えます。月の表示では時刻が決まらないので start は null です。 */
export function dragGrip(todo, onDrop) {
  return h('span', {
    class: 'grip',
    title: 'カレンダーへドラッグして予定に入れる',
    'aria-hidden': 'true',
    onpointerdown: (e) => { if (e.isPrimary && e.button === 0) startDrag(e, todo, onDrop); },
  }, '⠿');
}

function startDrag(e, todo, onDrop) {
  e.preventDefault();
  const { pointerId } = e;
  const finish = holdUpdates();
  const ghost = h('div', { class: 'drag-ghost' }, todo.title);
  const preview = h('div', { class: 'week-drop' });
  const scroller = document.querySelector('.week-scroll');
  let point = { x: e.clientX, y: e.clientY };
  let target = null;
  let frame = 0;
  document.body.append(ghost);

  /** 指の下にあるマスを調べ、入る場所を見せます。マス目の外なら何も選びません。 */
  function locate() {
    ghost.style.transform = `translate(${point.x}px, ${point.y}px)`;
    const column = document.elementFromPoint(point.x, point.y)?.closest('.week-day, .month-day');
    const isMonth = column?.classList.contains('month-day');
    for (const cell of document.querySelectorAll('.month-day.drop')) if (cell !== column) cell.classList.remove('drop');
    if (!column || isMonth) {
      column?.classList.add('drop');
      target = column ? { ymd: column.dataset.ymd, start: null } : null;
      preview.remove();
      return;
    }
    const minutes = slotAt(point.y - column.getBoundingClientRect().top, HOUR_HEIGHT);
    const start = new Date(jstDate(column.dataset.ymd).getTime() + minutes * 60000);
    target = { ymd: column.dataset.ymd, start };
    preview.style.top = `${(minutes / 60) * HOUR_HEIGHT}px`;
    preview.textContent = `${formatTime(start)}〜`;
    if (preview.parentNode !== column) column.append(preview);
  }

  function tick() {
    const box = scroller?.getBoundingClientRect();
    const head = scroller?.querySelector('.week-head');
    if (head && point.x > box.left && point.x < box.right) {
      if (point.y > box.bottom - EDGE) scroller.scrollTop += SCROLL_STEP;
      // 上の端は、日付の見出しの分だけ下げて判断します。
      else if (point.y < box.top + head.offsetHeight + EDGE / 2) scroller.scrollTop -= SCROLL_STEP;
    }
    locate();
    frame = requestAnimationFrame(tick);
  }

  function move(event) {
    if (event.pointerId === pointerId) point = { x: event.clientX, y: event.clientY };
  }
  function end(event) {
    if (event.pointerId !== pointerId) return;
    if (event.type === 'pointerup') {
      move(event);
      locate();
    } else target = null;
    stop();
    if (target) onDrop(todo, target);
  }
  function cancelByKey(event) {
    if (event.key === 'Escape') stop();
  }
  function stop() {
    cancelAnimationFrame(frame);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    removeEventListener('keydown', cancelByKey);
    ghost.remove();
    preview.remove();
    document.querySelector('.month-day.drop')?.classList.remove('drop');
    finish();
  }
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  addEventListener('keydown', cancelByKey);
  tick();
}
