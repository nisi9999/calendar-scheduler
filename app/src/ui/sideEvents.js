// iPhoneの予定タブと、左右2画面の右側に出す予定です。一覧と、1日の時間のマス目を切り替えられます。
import { h } from './dom.js';
import { mountCalendarView, newCalendarState } from './calendarView.js';
import { mountEventsView } from './eventsView.js';

const MODE_KEY = 'cs.sideEventsMode';
const MODES = [['list', '一覧'], ['day', '日']];
const dayState = newCalendarState('day');

export const isSideDay = () => localStorage.getItem(MODE_KEY) === 'day';

/** 切り替えたあとに onModeChange を呼びます。 */
export function mountSideEvents(container, { onModeChange }) {
  const body = h('div', { class: 'side-events-body' });
  const buttons = MODES.map(([mode, label]) => h('button', { type: 'button', onclick: () => {
    localStorage.setItem(MODE_KEY, mode);
    show();
    onModeChange();
  } }, label));
  container.append(h('div', { class: 'side-events' },
    h('div', { class: 'stick' }, h('div', { class: 'switcher', role: 'group', 'aria-label': '予定の表示' }, buttons)), body));
  let screen;

  function show() {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String((MODES[i][0] === 'day') === isSideDay())));
    body.replaceChildren();
    screen = isSideDay() ? mountCalendarView(body, { state: dayState, compact: true }) : mountEventsView(body);
  }
  show();
  return { update: () => screen.update() };
}
