/**
 * HTML要素を作る小さな道具です。
 * 文字は必ずテキストとして入れるので、予定のタイトルなどに記号が含まれていても安全です。
 * 例: h('button', { class: 'primary', onclick: save }, '保存')
 */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element && !key.startsWith('aria')) element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

/** 見出しつきの入力欄を作ります。 */
export const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

/** 選択肢の並びから <select> を作ります。options は [値, 表示名] の配列です。 */
export const select = (options, value, props = {}) =>
  h('select', props, options.map(([key, label]) => h('option', { value: key, selected: key === value }, label)));
