// 「Claudeに相談」を押したときに出す画面です。頼みごとをコピーして、Claudeアプリを開きます。
import { h, field } from './dom.js';
import { PRESETS, buildRequest } from '../logic/claudeRequest.js';

/** url はClaudeを開く先です。開いたときに onOpen を呼びます。 */
export function openAskClaude(url, onOpen) {
  const text = h('textarea', { rows: 4, placeholder: '例：来週の土曜の午前にジムを入れて' });
  const note = h('p', { class: 'hint', role: 'status' }, '文章をコピーしてClaudeを開きます。開いたら、貼り付けて送ってください。');
  const choose = (preset) => { text.value = preset.text; };

  // リンクのまま開くので、iPhoneではClaudeアプリに切り替わります。
  const copyAndOpen = h('a', { class: 'button primary', href: url, target: '_blank', rel: 'noopener', onclick: async () => {
    onOpen();
    try {
      await navigator.clipboard.writeText(buildRequest(text.value));
      dialog.close();
    } catch {
      note.textContent = 'コピーできませんでした。下の文章を選んでコピーしてください。';
      text.value = buildRequest(text.value);
      text.rows = 10;
    }
  } }, 'コピーしてClaudeを開く');

  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove() },
    h('h2', {}, 'Claudeに頼む'),
    h('div', { class: 'presets' }, PRESETS.map((preset) => h('button', { type: 'button', onclick: () => choose(preset) }, preset.label))),
    field('頼みたいこと（自由に書き換えられます）', text),
    note,
    h('div', { class: 'buttons' }, copyAndOpen,
      h('a', { class: 'button', href: url, target: '_blank', rel: 'noopener', onclick: () => { onOpen(); dialog.close(); } }, '開くだけ'),
      h('button', { type: 'button', onclick: () => dialog.close() }, 'やめる')));
  document.body.append(dialog);
  dialog.showModal();
}
