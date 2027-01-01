// 設定タブの「配色」です。選ぶとすぐに変わり、この端末に残ります。
import { h } from './dom.js';
import { COLORS, MODES } from '../logic/themes.js';

export function themeCard() {
  return h('section', { class: 'card' },
    h('h2', {}, '配色'),
    choices('cs.color', COLORS, '色', 'colors', (id) => h('span', { class: 'swatch', 'data-color': id })),
    choices('cs.mode', MODES, '明るさ', 'switcher'),
    h('p', { class: 'hint' }, 'この端末だけに反映されます。'));
}

function choices(key, options, label, className, icon = () => null) {
  const buttons = options.map(([id, name]) => h('button', { type: 'button', onclick: () => {
    localStorage.setItem(key, id);
    document.dispatchEvent(new Event('themechange')); // theme.js が色を入れ替えます。
    show();
  } }, icon(id), name));
  function show() {
    const current = localStorage.getItem(key) ?? options[0][0];
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(options[i][0] === current)));
  }
  show();
  return h('div', { class: className, role: 'group', 'aria-label': label }, buttons);
}
