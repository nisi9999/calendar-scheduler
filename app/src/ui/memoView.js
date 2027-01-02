// メモタブです。一覧と、1件を書く画面を切り替えます。
import { h } from './dom.js';
import { confirmDialog } from './confirm.js';
import { errorContent, showError } from './notice.js';
import { formatDayHeader, formatTime } from './format.js';
import {
  listMemos, loadMemos, openMemo, createMemo, editMemo, saveMemo, removeMemo, memoByKey, isUnsaved, addPhoto, photoBlob,
} from '../memos.js';
import { appendText } from '../logic/photoText.js';
import { openPhoto } from './photoDialog.js';
import { shrinkPhoto } from './shrinkPhoto.js';

// 入力が止まってから、自動で保存するまでの時間です。
const SAVE_DELAY_MS = 1500;
// 画面の向きやタブを変えても同じメモに戻れるよう、開いているメモを覚えておきます。
let openKey = null;
let timer = null;

export function mountMemoView(container) {
  let editor = null; // { memo, title, text, status, link, photos }
  let loading = true;
  let opening = false; // 選んだメモを読み込んでいる間は、一覧に戻しません。
  const message = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const body = h('div', { class: 'memo-body' });
  container.append(h('div', { class: 'memo-view' }, message, body));

  function showMessage(...content) {
    message.replaceChildren(...content);
    message.hidden = !content.length;
  }

  function renderList() {
    editor = null;
    const memos = listMemos();
    const empty = loading ? 'メモを読み込んでいます…' : 'メモはまだありません。';
    body.replaceChildren(
      h('div', { class: 'memo-head' }, h('button', { type: 'button', class: 'primary memo-new', onclick: () => show(createMemo(), true) }, '＋ 新しいメモ')),
      memos.length
        ? h('ul', { class: 'rows' }, memos.map((item) => h('li', {},
          h('button', { type: 'button', class: 'event', onclick: () => open(item) },
            h('span', { class: 'what' },
              h('span', { class: 'name' }, titleOf(item)),
              item.unsaved && h('span', { class: 'overlap' }, '未保存'),
              item.editedAt && h('span', { class: 'sub' }, formatEdited(item.editedAt)))))))
        : h('p', { class: 'empty' }, empty));
  }

  async function open(item) {
    showMessage();
    const known = item.key && memoByKey(item.key);
    if (known) {
      show(known);
      return;
    }
    const waiting = h('p', { class: 'empty' }, 'メモを開いています…');
    body.replaceChildren(waiting);
    opening = true;
    try {
      const memo = await openMemo(item.id);
      if (waiting.isConnected) show(memo);
    } catch (error) {
      if (!waiting.isConnected) return;
      renderList();
      showMessage(...errorContent(error));
    } finally {
      opening = false;
    }
  }

  function show(memo, isNew = false) {
    openKey = memo.key;
    showMessage();
    const title = h('input', { type: 'text', class: 'memo-title', value: memo.title, maxLength: 200, placeholder: '題名', 'aria-label': '題名', autocomplete: 'off', readOnly: !memo.editable });
    const text = h('textarea', { class: 'memo-text', value: memo.text, placeholder: 'ここに書く', 'aria-label': 'メモ', readOnly: !memo.editable });
    const status = h('span', { class: 'memo-status', role: 'status' });
    const link = h('a', { class: 'button small', target: '_blank', rel: 'noopener' }, 'Notionで開く');
    const photos = h('div', { class: 'memo-photos', role: 'group', 'aria-label': '写真' });
    const change = () => edit(memo, { title: title.value, text: text.value });
    title.addEventListener('input', change);
    text.addEventListener('input', change);
    title.addEventListener('keydown', (e) => {
      // 変換を確定するEnterでは動かないようにします。
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); text.focus(); }
    });
    editor = { memo, title, text, status, link, photos };
    body.replaceChildren(
      h('div', { class: 'memo-bar' },
        h('button', { type: 'button', class: 'small', onclick: () => close(memo) }, '‹ 一覧'),
        status, link,
        h('button', { type: 'button', class: 'small danger', onclick: () => remove(memo) }, '削除')),
      !memo.editable && h('p', { class: 'hint' }, '太字や箇条書きなどがあるメモです。崩さないよう、ここでは読むだけにしています。') || '',
      title, text, photos);
    updateStatus();
    renderPhotos();
    if (isNew) title.focus();
  }

  function edit(memo, changes) {
    editMemo(memo, changes);
    updateStatus();
    clearTimeout(timer);
    timer = setTimeout(() => save(memo), SAVE_DELAY_MS);
  }

  /** 写真を並べます。入れ替わりがなければ、ちらつかないようそのままにします。 */
  function renderPhotos() {
    if (!editor) return;
    const { memo, photos } = editor;
    const shown = JSON.stringify([memo.photos, memo.editable]);
    if (photos.dataset.shown === shown) return;
    photos.dataset.shown = shown;
    photos.replaceChildren(...memo.photos.map((photo, i) => thumbnail(memo, photo, i)), ...(memo.editable ? [addButton(memo)] : []));
  }

  function thumbnail(memo, photo, index) {
    const button = h('button', { type: 'button', class: 'memo-photo', 'aria-label': `写真${index + 1}${photo.id ? '' : '（未送信）'}`, onclick: () => openPhoto(memo, photo, {
      editable: memo.editable,
      onText: (added) => {
        edit(memo, { text: appendText(memo.text, added) });
        update();
        if (editor?.memo === memo) editor.text.scrollTop = editor.text.scrollHeight;
      },
      onRemoved: update,
    }) });
    const badge = !photo.id && h('span', { class: 'memo-waiting' }, '未送信');
    button.append(...[badge].filter(Boolean));
    photoBlob(memo, photo).then((blob) => {
      const url = URL.createObjectURL(blob);
      const done = () => URL.revokeObjectURL(url);
      button.prepend(h('img', { src: url, alt: '', onload: done, onerror: done }));
    }).catch(() => {
      button.prepend(h('span', { class: 'sub' }, '表示できません'));
      // 通信が戻ったあと、次に画面を更新するときに読み直します。
      if (editor?.memo === memo) editor.photos.dataset.shown = '';
    });
    return button;
  }

  /** iPhoneやiPadでは、押すと「写真を撮る」か「写真ライブラリ」かを選べます。 */
  function addButton(memo) {
    const input = h('input', { type: 'file', accept: 'image/*', multiple: true, 'aria-label': '写真を付ける' });
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = ''; // 同じ写真をもう一度選んだときにも反応するようにします。
      await attach(memo, files);
    });
    return h('label', { class: 'button memo-photo-add' }, h('span', { 'aria-hidden': 'true' }, '＋'), '写真', input);
  }

  async function attach(memo, files) {
    let failed = null;
    showMessage();
    for (const [i, file] of files.entries()) {
      if (editor?.memo === memo) editor.status.textContent = files.length > 1 ? `写真を準備中…（${i + 1}/${files.length}）` : '写真を準備中…';
      try {
        const blob = await shrinkPhoto(file);
        if (!memoByKey(memo.key)) return; // 準備している間に、メモが消されていました。
        await addPhoto(memo, blob);
        renderPhotos();
      } catch (error) {
        failed = error;
      }
    }
    updateStatus();
    await save(memo);
    if (failed) showMessage(...errorContent(failed));
  }

  function updateStatus(saving = false) {
    if (!editor) return;
    const { memo, status, link } = editor;
    status.textContent = saving ? '保存中…' : isUnsaved(memo) ? '未保存' : memo.id ? '保存済み' : '';
    link.hidden = !memo.url;
    if (memo.url) link.href = memo.url;
  }

  async function save(memo) {
    clearTimeout(timer);
    if (!isUnsaved(memo)) return;
    if (editor?.memo === memo) updateStatus(true);
    try {
      const result = await saveMemo(memo);
      showMessage(...(result === 'conflict' ? [h('span', {}, 'Notionでも書き換えられていたので、両方残しました。ここで書いた方は「（手元の控え）」という名前のメモにあります。')] : []));
      update();
    } catch (error) {
      updateStatus();
      renderPhotos();
      if (container.isConnected) showMessage(...errorContent(error), h('span', { class: 'sub' }, '書いた内容と写真は、この端末に残っています。'));
      else showError(error);
    }
  }

  function close(memo) {
    openKey = null;
    showMessage();
    renderList();
    save(memo).then(() => { if (!editor) renderList(); });
  }

  async function remove(memo) {
    const note = memo.id ? '\nNotionのゴミ箱に移ります。' : '';
    if (!(await confirmDialog(`「${titleOf(memo)}」を削除します。よろしいですか？${note}`, { ok: '削除する', danger: true }))) return;
    clearTimeout(timer);
    try {
      await removeMemo(memo);
      openKey = null;
      showMessage();
      renderList();
    } catch (error) {
      showMessage(...errorContent(error));
    }
  }

  /** 一覧や、Notion側で変わった内容を画面に反映します。入力中の文字は変えません。 */
  function update() {
    if (!editor) {
      if (!opening) renderList();
      return;
    }
    const { memo, title, text } = editor;
    if (title.readOnly === memo.editable) {
      show(memo); // 読むだけかどうかが変わったので、作り直します。
      return;
    }
    if (title.value !== memo.title) title.value = memo.title;
    if (text.value !== memo.text) text.value = memo.text;
    updateStatus();
    renderPhotos();
  }

  async function reload() {
    try {
      await loadMemos();
      loading = false;
      showMessage();
    } catch (error) {
      loading = false;
      showMessage(...errorContent(error));
    }
    update();
  }

  const current = openKey && memoByKey(openKey);
  if (current) show(current);
  else renderList();
  reload();
  return { update, reload };
}

const titleOf = ({ title, text }) => title.trim() || text?.trim().split('\n')[0].slice(0, 40) || '無題';
const formatEdited = (value) => `${formatDayHeader(new Date(value))} ${formatTime(new Date(value))}`;
