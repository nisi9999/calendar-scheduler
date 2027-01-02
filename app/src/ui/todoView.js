// To Doタブです。
import { h, field, select } from './dom.js';
import { confirmDialog } from './confirm.js';
import { describeError, errorContent, showError, showNotice } from './notice.js';
import { formatDayHeader, formatTime } from './format.js';
import { dragGrip } from './dragTodo.js';
import { openGroupDialog } from './groupDialog.js';
import { data, loadTodos, saveCache } from '../data.js';
import { addTodo, updateTodo, deleteTodo } from '../google/sheets.js';
import { newTodo, sortTodos } from '../logic/todoRows.js';
import { groupNames, groupSections, UNGROUPED } from '../logic/todoGroups.js';
import { eventsByTodo } from '../logic/todoEvents.js';
import { jstDate, toYmd, toRange } from '../logic/time.js';
import { syncDone } from '../scheduling.js';

/**
 * getPlanner は、隣にカレンダーが出ていれば次の2つを持つものを、出ていなければ null を返します。
 * onDrop(todo, { ymd, start }) … カレンダーに落としたとき　onJump(event) … 予定の日時を押したとき
 * onEventsChanged は、完了の印で予定の名前が変わったときに呼びます。
 */
export function mountTodoView(container, { getPlanner = () => null, onEventsChanged = () => {} } = {}) {
  let onlyUnplanned = false;
  let showDone = false;
  const sections = new Map(); // 分類の名前 → 画面。書きかけの文字が消えないよう、読み込み直しても使い回します。
  const names = () => groupNames(data.groups, data.todos);
  const countOf = (name) => data.todos.filter((todo) => !todo.done && todo.group === name).length;
  const editGroups = () => openGroupDialog(names(), countOf, () => reload().catch(showError));

  const left = h('span', { class: 'sub' });
  const addButton = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'タスクを追加する', onclick: () => openEditor(null, names(), reload) }, '＋');
  const menuButton = h('button', { type: 'button', class: 'icon-button', 'aria-label': '分類を編集する', onclick: editGroups }, '⋯');
  const head = h('div', { class: 'todo-head' }, h('h2', {}, 'タスク'), left, addButton, menuButton);
  const body = h('div');
  const firstGroup = h('button', { type: 'button', class: 'todo-add', onclick: editGroups }, '＋ 分類を作る');
  const unplannedButton = h('button', { type: 'button', class: 'unplanned', onclick: () => { onlyUnplanned = !onlyUnplanned; update(); } }, '未予定のみ');
  const doneButton = h('button', { type: 'button', class: 'done-toggle', onclick: () => { showDone = !showDone; update(); } });
  const doneList = h('ul', { class: 'done-list' });
  const foot = h('div', { class: 'todo-foot' }, unplannedButton, doneButton);
  const loading = h('p', { class: 'empty' }, 'To Doを読み込んでいます…');
  container.append(h('div', { class: 'todo-view' }, head, loading, body, firstGroup, foot, doneList));

  async function moveTo(todo, group) {
    if (group === todo.group) return;
    try {
      const updated = await updateTodo(todo, { group });
      data.todos = data.todos.map((item) => (item.id === todo.id ? updated : item));
      saveCache();
      showNotice();
      update();
    } catch (error) {
      showError(error);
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
    const ready = Boolean(data.todos);
    loading.hidden = ready;
    for (const part of [body, foot, addButton, menuButton]) part.hidden = !ready;
    firstGroup.hidden = !ready || names().length > 0;
    if (!ready) return;
    const todos = sortTodos(data.todos);
    const open = todos.filter((todo) => !todo.done);
    const done = todos.filter((todo) => todo.done);
    const planner = getPlanner();
    const planned = eventsByTodo(data.linked ?? data.events);
    const row = (todo) => renderTodo(todo, { toggle, moveTo, planner, event: planned.get(todo.id), edit: () => openEditor(todo, names(), reload) });

    left.textContent = open.length ? `残り${open.length}件` : 'すべて完了';
    const shown = onlyUnplanned ? open.filter((todo) => !planned.has(todo.id)) : open;
    const groups = groupSections(shown, names());
    for (const { name, todos: items } of groups) {
      if (!sections.has(name)) sections.set(name, mountSection(name, reload));
      sections.get(name).list.replaceChildren(...items.map(row));
    }
    const roots = groups.map(({ name }) => sections.get(name).root);
    // 並びが変わったときだけ置き直します。置き直すと、入力中のキーボードが閉じてしまうためです。
    if (roots.length !== body.children.length || roots.some((root, i) => body.children[i] !== root)) body.replaceChildren(...roots);

    unplannedButton.setAttribute('aria-pressed', String(onlyUnplanned));
    doneButton.textContent = `完了済み（${done.length}）`;
    doneButton.setAttribute('aria-expanded', String(showDone));
    doneButton.hidden = !done.length;
    doneList.hidden = !showDone || !done.length;
    doneList.replaceChildren(...done.map(row));
  }
  return { update };
}

/** 1つの分類です。「＋ タスクを追加」を押すと、その場で入力欄に変わり、続けて何件でも足せます。 */
function mountSection(name, reload) {
  const label = name || UNGROUPED;
  const list = h('ul');
  const input = h('input', { type: 'text', placeholder: 'やることを追加', 'aria-label': `${label}に追加するやること`, autocomplete: 'off', enterKeyHint: 'done', onblur: () => { if (!input.value.trim()) show(false); } });
  const form = h('form', { class: 'todo-inline', hidden: true, onsubmit: add }, input, h('button', { type: 'submit', class: 'primary', onpointerdown: (e) => e.preventDefault() }, '追加'));
  const start = () => { show(true); input.focus(); };
  const opener = h('button', { type: 'button', class: 'todo-add', 'aria-label': `${label}にタスクを追加`, onclick: start }, '＋ タスクを追加');
  let sending = Promise.resolve();

  function show(editing) {
    form.hidden = !editing;
    opener.hidden = editing;
  }

  function add(e) {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    // 続けて入力できるよう先に空にして、送るのは1件ずつ順番にします。
    input.value = '';
    const waiting = h('li', { class: 'todo waiting' }, h('span', { class: 'check' }), h('span', {}, title));
    list.append(waiting);
    sending = sending.then(async () => {
      try {
        await addTodo(newTodo(title, { group: name }));
      } catch (error) {
        waiting.remove();
        // 入力した内容は消さずに戻します。次を書き始めていたら、その前に足します。
        input.value = [title, input.value].filter(Boolean).join(' ');
        show(true);
        showError(error);
        return;
      }
      await reload().catch(showError);
    });
  }

  const root = h('section', { class: 'todo-group', 'data-group': name },
    h('div', { class: 'group-head' }, h('h3', {}, label),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': `${label}に追加`, onclick: start }, '＋')),
    list, opener, form);
  return { root, list };
}

function renderTodo(todo, { toggle, moveTo, planner, event, edit }) {
  const checkbox = h('input', { type: 'checkbox', class: 'round', checked: todo.done, 'aria-label': `${todo.title}を完了にする`, onchange: () => toggle(todo, checkbox) });
  const isLate = !todo.done && todo.due && todo.due < toYmd(new Date());
  return h('li', { class: todo.done ? 'todo done' : 'todo' },
    h('label', { class: 'check' }, checkbox),
    h('button', { type: 'button', class: 'event', onclick: edit },
      h('span', { class: 'what' },
        h('span', { class: 'name' }, todo.title),
        event && h('span', { class: 'sub planned-time' }, formatPlanned(event)),
        todo.due && h('span', { class: isLate ? 'overlap' : 'sub due' }, `${formatDayHeader(jstDate(todo.due))}${isLate ? ' 期限切れ' : 'まで'}`),
        todo.memo && h('span', { class: 'sub' }, todo.memo))),
    event && plannedMark(event, planner),
    !todo.done && dragGrip(todo, { onDrop: planner?.onDrop, onGroup: moveTo }));
}

/** 予定に入れてある印です。隣にカレンダーが出ているときだけ、押すとその予定へ移ります。 */
function plannedMark(event, planner) {
  // 日時は名前の下にも書いてあるので、押せない印は読み上げません。
  if (!planner) return h('span', { class: 'planned', 'aria-hidden': 'true' }, '↗');
  return h('button', { type: 'button', class: 'planned', 'aria-label': `予定を見る（${formatPlanned(event)}）`, onclick: () => planner.onJump(event) }, '↗');
}

/** 予定に入れた日時を「1/5 11:00–12:00」の形にします。 */
function formatPlanned(event) {
  const { start, end } = toRange(event);
  const day = (date) => toYmd(date).split('-').slice(1).map(Number).join('/');
  if (event.start.date) return `${day(start)} 終日`;
  return `${day(start)} ${formatTime(start)}–${day(end) === day(start) ? '' : `${day(end)} `}${formatTime(end)}`;
}

/** To Doの編集画面です。todo が null なら、新しく足します。 */
function openEditor(todo, groups, reload) {
  const title = h('input', { type: 'text', value: todo?.title ?? '', autocomplete: 'off' });
  const due = h('input', { type: 'date', value: todo?.due ?? '' });
  const memo = h('textarea', { rows: 3, value: todo?.memo ?? '' });
  const before = todo?.group ?? '';
  // 終わったTo Doには、もう一覧に無い分類が残っていることがあります。
  const options = before && !groups.includes(before) ? [...groups, before] : groups;
  const group = select([...options.map((name) => [name, name]), ['', UNGROUPED]], before);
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
    const after = { title: title.value.trim(), due: due.value || null, memo: memo.value, group: group.value };
    if (!todo) {
      const { title: name, ...rest } = after;
      await addTodo(newTodo(name, rest));
      return true;
    }
    const changes = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== (todo[key] ?? (key === 'group' ? '' : null))));
    if (Object.keys(changes).length) await updateTodo(todo, changes);
    return true;
  }

  async function remove() {
    if (!(await confirmDialog(`「${todo.title}」を削除します。よろしいですか？`, { ok: '削除する', danger: true }))) return false;
    await deleteTodo(todo);
    return true;
  }

  const buttons = h('div', { class: 'buttons' },
    h('button', { type: 'submit', class: 'primary' }, todo ? '保存' : '追加'),
    ...(todo ? [h('button', { type: 'button', class: 'danger', onclick: () => run(remove) }, '削除')] : []),
    h('button', { type: 'button', onclick: () => dialog.close() }, 'やめる'));
  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove() },
    h('form', { onsubmit: (e) => { e.preventDefault(); run(save); } },
      h('h2', {}, todo ? 'To Doを編集する' : 'To Doを追加する'), field('やること', title), field('分類', group), field('期限', due), field('メモ', memo), errorBox, buttons));
  document.body.append(dialog);
  dialog.showModal();
}
