import { h, field } from './dom.js';

/** 時刻を1つ聞きます。「HH:MM」の形で返し、やめた場合は null です。 */
export function askTime(message, initial = '09:00') {
  return new Promise((resolve) => {
    let result = null;
    const time = h('input', { type: 'time', value: initial, required: true });
    const dialog = h('dialog', { class: 'confirm', onclose: () => { dialog.remove(); resolve(result); } },
      h('form', { onsubmit: (e) => { e.preventDefault(); result = time.value; dialog.close(); } },
        h('p', {}, message),
        field('開始時刻', time),
        h('div', { class: 'confirm-buttons' },
          h('button', { type: 'submit', class: 'primary' }, '予定に入れる'),
          h('button', { type: 'button', onclick: () => dialog.close() }, 'やめる'))));
    document.body.append(dialog);
    dialog.showModal();
  });
}
