// To Doタブです。
import { h, field } from './dom.js';
import { confirmDialog } from './confirm.js';
import { describeError, errorContent, showError, showNotice } from './notice.js';
import { formatDayHeader, formatTime } from './format.js';
import { dragGrip } from './dragTodo.js';
import { data, loadTodos, saveCache } from '../data.js';
import { addTodo, updateTodo, deleteTodo } from '../google/sheets.js';
import { newTodo, sortTodos } from '../logic/todoRows.js';
import { eventsByTodo } from '../logic/todoEvents.js';
import { jstDate, toYmd, toRange } from '../logic/time.js';
import { syncDone } from '../scheduling.js';

/**
 * getPlanner は、隣にカレンダーが出ていれば次の2つを持つものを、出ていなければ null を返します。
 * onDrop(todo, { ymd, start }) … カレンダーに落としたとき　onJump(event) … 予定の日時を押したとき
 * onEventsChanged は、完了の印で予定の名前が変わったときに呼びます。
 */
export function mountTodoView(container, { getPlanner = () => null, onEventsChanged = () => {} } = {}) {
  const title = h('input', { type: 'text', placeholder: 'やることを追加', 'aria-label': 'やること', autocomplete: 'off', enterKeyHint: 'done' });
  const due = h('input', { type: 'date' });
  const memo = h('input', { type: 'text', autocomplete: 'off' });
  const addButton = h('button', { type: 'submit', class: 'primary' }, '追加');
  const form = h('form', { class: 'todo-add', onsubmit: add },
    h('div', { class: 'todo-add-row' }, title, addButton),
    h('details', {}, h('summary', {}, '期限・メモを付ける'), field('期限', due), field('メモ', memo)));
  const openList = h('div');
  const doneList = h('ul', { class: 'rows' });
  const doneLabel = h('summary');
  const doneBox = h('details', { class: 'done-box' }, doneLabel, doneList);
  container.append(form, openList, doneBox);

  async function add(e) {
    e.preventDefault();
    if (!title.value.trim()) return;
    addButton.disabled = true;
    try {
      await addTodo(newTodo(title.value.trim(), { due: due.value || null, memo: memo.value }));
      for (const input of [title, due, memo]) input.value = '';
      await reload();
    } catch (error) {
      showError(error); // 入力した内容は消さずに残します。
    } finally {
      addButton.disabled = false;
    }
  }

  async function reload() {
    await loadTodos();
    showNotice();
    update();
  }

  async function toggle(todo, checkbox) {
    const done = checkbox.checked;
    checkbox.disabled = true;
    try {
      const updated = await updateTodo(todo, { done, doneAt: done ? new Date().toISOString() : null });
      data.todos = data.todos.map((item) => (item.id === todo.id ? updated : item));
      saveCache();
      showNotice();
      update();
    } catch (error) {
      checkbox.checked = !done;
      checkbox.disabled = false;
      showError(error);
      return;
    }
    try {
      if (await syncDone(todo, done)) onEventsChanged();
    } catch (error) {
      // To Do自体は保存できているので、予定に反映できなかったことだけを伝えます。
      showNotice(h('span', {}, `To Doは保存しましたが、予定の「【完了】」を変えられませんでした。${describeError(error)}`));
    }
  }

  function update() {
    if (!data.todos) {
      openList.replaceChildren(h('p', { class: 'empty' }, 'To Doを読み込んでいます…'));
      doneBox.hidden = true;
      return;
    }
    const todos = sortTodos(data.todos);
    const open = todos.filter((todo) => !todo.done);
    const done = todos.filter((todo) => todo.done);
    const planner = getPlanner();
    const planned = planner ? eventsByTodo(data.linked ?? data.events) : new Map();
    const row = (todo) => renderTodo(todo, toggle, () => openEditor(todo, reload), planner, planned.get(todo.id));
    openList.replaceChildren(open.length
      ? h('ul', { class: 'rows' }, open.map(row))
      : h('p', { class: 'empty' }, 'やることはありません。'));
    doneLabel.textContent = `完了済み（${done.length}）`;
    doneList.replaceChildren(...done.map(row));
    doneBox.hidden = !done.length;
  }
  return { update };
}

function renderTodo(todo, toggle, edit, planner, event) {
  const checkbox = h('input', { type: 'checkbox', checked: todo.done, 'aria-label': `${todo.title}を完了にする`, onchange: () => toggle(todo, checkbox) });
  const isLate = !todo.done && todo.due && todo.due < toYmd(new Date());
  return h('li', { class: todo.done ? 'todo done' : 'todo' },
    h('label', { class: 'check' }, checkbox),
    h('button', { type: 'button', class: 'event', onclick: edit },
      h('span', { class: 'what' },
        h('span', { class: 'name' }, todo.title),
        todo.due && h('span', { class: isLate ? 'overlap' : 'sub due' }, `${formatDayHeader(jstDate(todo.due))}${isLate ? ' 期限切れ' : 'まで'}`),
        todo.memo && h('span', { class: 'sub' }, todo.memo))),
    event && h('button', { type: 'button', class: 'planned', 'aria-label': `予定を見る（${formatPlanned(event)}）`, onclick: () => planner.onJump(event) }, `↗ ${formatPlanned(event)}`),
    planner && !todo.done && dragGrip(todo, planner.onDrop));
}

/** 予定に入れた日時を「1/5 11:00」の形にします。 */
function formatPlanned(event) {
  const { start } = toRange(event);
  const [, month, day] = toYmd(start).split('-').map(Number);
  return `${month}/${day}${event.start.date ? '' : ` ${formatTime(start)}`}`;
}

function openEditor(todo, reload) {
  const title = h('input', { type: 'text', value: todo.title, autocomplete: 'off' });
  const due = h('input', { type: 'date', value: todo.due ?? '' });
  const memo = h('textarea', { rows: 3, value: todo.memo });
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const showFormError = (...content) => { errorBox.replaceChildren(...content); errorBox.hidden = false; };

  async function run(action) {
    const all = [...buttons.children];
    all.forEach((button) => { button.disabled = true; });
    try {
      if (!(await action())) return;
      dialog.close();
      // ここから先は読み込み直しだけなので、失敗しても画面上部で知らせます。
      await reload().catch(showError);
    } catch (error) {
      showFormError(...errorContent(error));
    } finally {
      all.forEach((button) => { button.disabled = false; });
    }
  }

  async function save() {
    if (!title.value.trim()) {
      showFormError('やることを入れてください');
      return false;
    }
    // 変えた項目だけを送り、Claudeが同時に直した項目を上書きしないようにします。
    const after = { title: title.value.trim(), due: due.value || null, memo: memo.value };
    const changes = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== todo[key]));
    if (Object.keys(changes).length) await updateTodo(todo, changes);
    return true;
  }

  async function remove() {
    if (!(await confirmDialog(`「${todo.title}」を削除します。よろしいですか？`, { ok: '削除する', danger: true }))) return false;
    await deleteTodo(todo);
    return true;
  }

  const buttons = h('div', { class: 'buttons' },
    h('button', { type: 'submit', class: 'primary' }, '保存'),
    h('button', { type: 'button', class: 'danger', onclick: () => run(remove) }, '削除'),
    h('button', { type: 'button', onclick: () => dialog.close() }, 'やめる'));
  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove() },
    h('form', { onsubmit: (e) => { e.preventDefault(); run(save); } },
      h('h2', {}, 'To Doを編集する'), field('やること', title), field('期限', due), field('メモ', memo), errorBox, buttons));
  document.body.append(dialog);
  dialog.showModal();
}
