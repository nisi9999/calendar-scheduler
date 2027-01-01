// To Doの分類を、追加・名前変更・並べ替え・削除する画面です。「保存」を押すまでは何も変わりません。
import { h } from './dom.js';
import { errorContent } from './notice.js';
import { saveGroups } from '../google/sheets.js';
import { planGroupEdit } from '../logic/todoGroups.js';

/** names は今の分類、countOf(name) は入っているTo Doの数です。保存できたら onSaved を呼びます。 */
export function openGroupDialog(names, countOf, onSaved) {
  const drafts = names.map((name) => ({ from: name, name }));
  const list = h('ul', { class: 'group-edit' });
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });

  function move(index, step) {
    const [draft] = drafts.splice(index, 1);
    drafts.splice(index + step, 0, draft);
    render();
  }

  function render() {
    list.replaceChildren(...drafts.map((draft, i) => {
      const label = draft.name || '新しい分類';
      const count = draft.from ? countOf(draft.from) : 0;
      return h('li', {},
        h('input', { type: 'text', value: draft.name, placeholder: '例：仕事', 'aria-label': '分類の名前', autocomplete: 'off', oninput: (e) => { draft.name = e.target.value; } }),
        h('button', { type: 'button', class: 'icon-button', 'aria-label': `${label}を上へ`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { type: 'button', class: 'icon-button', 'aria-label': `${label}を下へ`, disabled: i === drafts.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { type: 'button', class: 'icon-button danger', 'aria-label': `${label}を削除${count ? `（To Do ${count}件は未分類へ）` : ''}`, onclick: () => { drafts.splice(i, 1); render(); } }, '×'));
    }));
  }

  function addRow() {
    drafts.push({ from: null, name: '' });
    render();
    list.lastElementChild.querySelector('input').focus();
  }

  async function save(e) {
    e.preventDefault();
    errorBox.hidden = true;
    saveButton.disabled = true;
    try {
      // 名前を入れずに残した新しい行は、足さなかったことにします。
      await saveGroups(names, planGroupEdit(names, drafts.filter((draft) => draft.from || draft.name.trim())));
      dialog.close();
      onSaved();
    } catch (error) {
      errorBox.replaceChildren(...errorContent(error));
      errorBox.hidden = false;
    } finally {
      saveButton.disabled = false;
    }
  }

  const saveButton = h('button', { type: 'submit', class: 'primary' }, '保存');
  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove() },
    h('form', { onsubmit: save },
      h('h2', {}, '分類を編集する'),
      list,
      h('button', { type: 'button', class: 'group-new', onclick: addRow }, '＋ 分類を追加'),
      h('p', { class: 'hint' }, '分類を消しても、中のTo Doは消えずに「未分類」へ移ります。'),
      errorBox,
      h('div', { class: 'buttons' }, saveButton, h('button', { type: 'button', onclick: () => dialog.close() }, 'やめる'))));
  render();
  document.body.append(dialog);
  dialog.showModal();
  if (!drafts.length) addRow();
}
