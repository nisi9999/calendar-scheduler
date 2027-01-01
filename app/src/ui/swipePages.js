// カレンダーを指で左右にめくる操作です。指の動きに合わせて、隣のページも一緒に動かします。
import { holdUpdates } from './dragTodo.js';
import { swipeAxis, pageTurn } from '../logic/swipe.js';

const SLIDE_MS = 240;
const GAP = 12; // ページとページの間のすき間です。

/**
 * frame の中だけで反応します。page は今のページの要素です。
 * makePage(direction) で隣のページ（前は -1、次は 1）を作り、めくり終えたら onTurn(direction) を呼びます。
 */
export function enableSwipe(frame, page, { makePage, onTurn }) {
  let swipe = null; // 指が触れている間の記録
  let finishSlide = null; // 滑っている途中なら、すぐに終わらせる処理
  let swipedAt = -Infinity;

  frame.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.pointerType === 'mouse') return;
    finishSlide?.();
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, axis: null, trail: [] };
  });

  frame.addEventListener('pointermove', (e) => {
    if (swipe?.id !== e.pointerId) return;
    const dx = e.clientX - swipe.x;
    if (!swipe.axis) {
      swipe.axis = swipeAxis(dx, e.clientY - swipe.y);
      if (swipe.axis === 'y') swipe = null;
      if (!swipe?.axis) return;
      // 途中で予定を描き直しても操作が途切れないよう、動きを枠で受け取り、描き直しも待ってもらいます。
      frame.setPointerCapture(e.pointerId);
      swipe.release = holdUpdates();
      swipe.width = frame.clientWidth + GAP;
      swipe.startX = e.clientX;
      swipe.pages = new Map();
    }
    swipe.dx = Math.max(-swipe.width, Math.min(swipe.width, e.clientX - swipe.startX));
    swipe.trail = [...swipe.trail.filter(({ at }) => e.timeStamp - at < 100), { x: e.clientX, at: e.timeStamp }];
    showNeighbor(swipe);
    place(swipe, swipe.dx);
  });

  frame.addEventListener('pointerup', (e) => {
    if (swipe?.id !== e.pointerId) return;
    const first = swipe.trail.find(({ at }) => e.timeStamp - at < 100);
    const velocity = first && e.timeStamp > first.at ? (e.clientX - first.x) / (e.timeStamp - first.at) : 0;
    end(pageTurn(swipe.dx, swipe.width ?? 1, velocity));
  });
  frame.addEventListener('pointercancel', (e) => { if (swipe?.id === e.pointerId) end(0); });
  // めくった指を離した場所の予定や空き枠が、押されたことにならないようにします。
  frame.addEventListener('click', (e) => {
    if (performance.now() - swipedAt < 400) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  /** 見えてくる側のページを、必要になったときに用意します。 */
  function showNeighbor({ dx, pages }) {
    const direction = -Math.sign(dx);
    if (!direction || pages.has(direction)) return;
    const neighbor = makePage(direction);
    neighbor.classList.add('neighbor');
    pages.set(direction, neighbor);
  }

  function place({ width, pages }, dx) {
    page.style.transform = `translateX(${dx}px)`;
    for (const [direction, neighbor] of pages) neighbor.style.transform = `translateX(${dx + direction * width}px)`;
  }

  function end(direction) {
    const current = swipe;
    swipe = null;
    if (current.axis !== 'x') return;
    swipedAt = performance.now();
    frame.classList.add('sliding');
    place(current, -direction * current.width);
    const timer = setTimeout(() => finishSlide?.(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SLIDE_MS);
    finishSlide = () => {
      clearTimeout(timer);
      finishSlide = null;
      frame.classList.remove('sliding');
      page.style.transform = '';
      if (direction) onTurn(direction);
      for (const neighbor of current.pages.values()) neighbor.remove();
      current.release();
    };
  }
}
