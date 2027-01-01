// メモタブです。一覧と、1件を書く画面を切り替えます。
import { h } from './dom.js';
import { confirmDialog } from './confirm.js';
import { errorContent, showError } from './notice.js';
import { formatDayHeader, formatTime } from './format.js';
import {
  listMemos, loadMemos, openMemo, createMemo, editMemo, saveMemo, removeMemo, memoByKey, isUnsaved,
} from '../memos.js';

// 入力が止まってから、自動で保存するまでの時間です。
const SAVE_DELAY_MS = 1500;
// 画面の向きやタブを変えても同じメモに戻れるよう、開いているメモを覚えておきます。
let openKey = null;
let timer = null;

export function mountMemoView(container) {
  let editor = null; // { memo, title, text, status }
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
      h('button', { type: 'button', class: 'primary memo-new', onclick: () => show(createMemo(), true) }, '＋ 新しいメモ'),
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
    const change = () => {
      editMemo(memo, { title: title.value, text: text.value });
      updateStatus();
      clearTimeout(timer);
      timer = setTimeout(() => save(memo), SAVE_DELAY_MS);
    };
    title.addEventListener('input', change);
    text.addEventListener('input', change);
    title.addEventListener('keydown', (e) => {
      // 変換を確定するEnterでは動かないようにします。
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); text.focus(); }
    });
    editor = { memo, title, text, status, link };
    body.replaceChildren(
      h('div', { class: 'memo-bar' },
        h('button', { type: 'button', class: 'small', onclick: () => close(memo) }, '‹ 一覧'),
        status, link,
        h('button', { type: 'button', class: 'small danger', onclick: () => remove(memo) }, '削除')),
      !memo.editable && h('p', { class: 'hint' }, '太字や画像などがあるメモです。崩さないよう、ここでは読むだけにしています。') || '',
      title, text);
    updateStatus();
    if (isNew) title.focus();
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
      if (container.isConnected) showMessage(...errorContent(error), h('span', { class: 'sub' }, '書いた内容は、この端末に残っています。'));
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
