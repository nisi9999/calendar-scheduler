// メモの写真を大きく見る画面です。写真の文字を読み取り、確かめてからメモに足すこともできます。
import { h } from './dom.js';
import { confirmDialog } from './confirm.js';
import { errorContent } from './notice.js';
import { photoBlob, removePhoto } from '../memos.js';
import { readPhotoText } from '../google/ocr.js';

/** onText は確かめ終わった文字、onRemoved は写真を消したときに呼びます。読むだけのメモでは editable を false にします。 */
export function openPhoto(memo, photo, { editable, onText, onRemoved }) {
  let url = null;
  const message = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const status = h('p', { class: 'hint', role: 'status' }, '写真を読み込んでいます…');
  const picture = h('div', { class: 'photo-large' });
  const result = h('div', { class: 'photo-result' });
  const buttons = h('div', { class: 'buttons photo-buttons' });
  const dialog = h('dialog', {
    class: 'sheet photo-sheet', 'aria-label': '写真',
    onclose: () => { dialog.remove(); if (url) URL.revokeObjectURL(url); },
  }, picture, status, message, result, buttons);
  const closeButton = (label) => h('button', { type: 'button', onclick: () => dialog.close() }, label);

  function showMessage(...content) {
    message.replaceChildren(...content);
    message.hidden = !content.length;
  }

  function showButtons(ready) {
    buttons.replaceChildren(...[
      editable && h('button', { type: 'button', class: 'primary', disabled: !ready, onclick: read }, '文字を読み取る'),
      editable && h('button', { type: 'button', class: 'danger', onclick: remove }, '写真を削除'),
      closeButton('閉じる'),
    ].filter(Boolean));
  }

  async function load() {
    showButtons(false);
    try {
      url = URL.createObjectURL(await photoBlob(memo, photo));
      const image = h('img', { src: url, alt: 'メモの写真' });
      // 細かい字を確かめられるよう、押すと拡大します。
      picture.replaceChildren(h('button', { type: 'button', 'aria-label': '写真を拡大・縮小', onclick: () => picture.classList.toggle('zoomed') }, image));
      status.textContent = '';
      showButtons(true);
    } catch (error) {
      status.textContent = '';
      showMessage(...errorContent(error));
    }
  }

  async function read() {
    showMessage();
    showButtons(false);
    status.textContent = '文字を読み取っています…';
    try {
      const text = await readPhotoText(await photoBlob(memo, photo));
      if (!dialog.open) return;
      status.textContent = '';
      if (text) check(text);
      else {
        showMessage('文字が見つかりませんでした。明るいところで、文字が大きく写るように撮ると読みやすくなります。');
        showButtons(true);
      }
    } catch (error) {
      status.textContent = '';
      showButtons(true);
      showMessage(...errorContent(error), h('span', { class: 'sub' }, '文字の読み取りには通信が必要です。写真はそのまま残っています。'));
    }
  }

  /** 読み取った文字を、写真と見比べて直してもらいます。 */
  function check(text) {
    const input = h('textarea', { 'aria-label': '読み取った文字', value: text });
    dialog.classList.add('checking');
    result.replaceChildren(h('p', { class: 'hint' }, '写真と見比べて、違うところを直してください。写真は押すと拡大します。'), input);
    buttons.replaceChildren(
      h('button', { type: 'button', class: 'primary', onclick: () => { onText(input.value); dialog.close(); } }, 'メモに足す'),
      closeButton('やめる'));
    dialog.scrollTop = 0;
  }

  async function remove() {
    const note = photo.id ? '\nNotionのメモからも消えます。' : '';
    if (!(await confirmDialog(`この写真を削除します。よろしいですか？${note}`, { ok: '削除する', danger: true }))) return;
    showMessage();
    status.textContent = '削除しています…';
    try {
      await removePhoto(memo, photo);
      dialog.close();
      onRemoved();
    } catch (error) {
      status.textContent = '';
      showMessage(...errorContent(error));
    }
  }

  document.body.append(dialog);
  dialog.showModal();
  load();
}
