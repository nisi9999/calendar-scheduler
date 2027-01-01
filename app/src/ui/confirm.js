import { h } from './dom.js';

/**
 * 選択肢を並べて選んでもらいます。選ばずに閉じた場合は null を返します。
 * choices は [{ label, value, kind }] で、kind に 'danger' や 'primary' を指定すると色が変わります。
 */
export function chooseDialog(message, choices, cancelLabel = 'やめる') {
  return new Promise((resolve) => {
    let result = null;
    const finish = (value) => { result = value; dialog.close(); };
    const dialog = h('dialog', { class: 'confirm', onclose: () => { dialog.remove(); resolve(result); } },
      h('p', {}, message),
      h('div', { class: 'confirm-buttons' },
        choices.map(({ label, value, kind }) => h('button', { type: 'button', class: kind, onclick: () => finish(value) }, label)),
        // うっかり実行を防ぐため、最初に選ばれているのは「やめる」側にします。
        h('button', { type: 'button', autofocus: true, onclick: () => finish(null) }, cancelLabel)));
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function confirmDialog(message, { ok = 'OK', cancel = 'やめる', danger = false } = {}) {
  const choice = { label: ok, value: true, kind: danger ? 'danger' : 'primary' };
  return (await chooseDialog(message, [choice], cancel)) === true;
}
