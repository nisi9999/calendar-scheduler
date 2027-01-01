// To Doの「⠿」をつかんで、カレンダーか別の分類に落とす操作です。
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

/**
 * つかむ部分を作ります。落とした場所を、次のどちらかで伝えます。
 * onDrop(todo, { ymd, start }) … カレンダー。月の表示では時刻が決まらないので start は null です。
 * onGroup(todo, 分類の名前) … To Doの分類。未分類は空です。
 */
export function dragGrip(todo, { onDrop, onGroup }) {
  return h('span', {
    class: 'grip',
    title: onDrop ? 'ドラッグして、カレンダーか別の分類へ' : 'ドラッグして、別の分類へ',
    'aria-hidden': 'true',
    onpointerdown: (e) => { if (e.isPrimary && e.button === 0) startDrag(e, todo, { onDrop, onGroup }); },
  }, '⠿');
}

/** To Doの一覧を縦に送る部分です。iPhoneではページ全体が動きます。 */
function listScroller(element) {
  const pane = element.closest('.pane-body');
  if (pane) return { scroll: (step) => { pane.scrollTop += step; }, box: () => pane.getBoundingClientRect() };
  return {
    scroll: (step) => scrollBy(0, step),
    // 上の題名と下のタブに隠れる部分は除きます。
    box: () => ({ left: 0, right: innerWidth, top: document.querySelector('.top').offsetHeight, bottom: document.getElementById('tabs').getBoundingClientRect().top }),
  };
}

function startDrag(e, todo, { onDrop, onGroup }) {
  e.preventDefault();
  const { pointerId } = e;
  const finish = holdUpdates();
  const ghost = h('div', { class: 'drag-ghost' }, todo.title);
  const preview = h('div', { class: 'week-drop' });
  const scroller = document.querySelector('.week-scroll');
  const list = listScroller(e.target);
  let point = { x: e.clientX, y: e.clientY };
  let target = null;
  let frame = 0;
  document.body.append(ghost);

  /** 指の下にあるマスを調べ、入る場所を見せます。マス目の外なら何も選びません。 */
  function locate() {
    ghost.style.transform = `translate(${point.x}px, ${point.y}px)`;
    const under = document.elementFromPoint(point.x, point.y);
    const group = under?.closest('.todo-group');
    for (const section of document.querySelectorAll('.todo-group.drop')) if (section !== group) section.classList.remove('drop');
    group?.classList.add('drop');
    const column = onDrop && under?.closest('.week-day, .month-day');
    const isMonth = column?.classList.contains('month-day');
    for (const cell of document.querySelectorAll('.month-day.drop')) if (cell !== column) cell.classList.remove('drop');
    if (!column || isMonth) {
      column?.classList.add('drop');
      target = column ? { ymd: column.dataset.ymd, start: null } : group ? { group: group.dataset.group } : null;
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
    const area = list.box();
    if (point.x > area.left && point.x < area.right) {
      if (point.y > area.bottom - EDGE) list.scroll(SCROLL_STEP);
      else if (point.y < area.top + EDGE) list.scroll(-SCROLL_STEP);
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
    if (target?.ymd) onDrop(todo, target);
    else if (target) onGroup(todo, target.group);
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
    document.querySelector('.month-day.drop, .todo-group.drop')?.classList.remove('drop');
    finish();
  }
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  addEventListener('keydown', cancelByKey);
  tick();
}
