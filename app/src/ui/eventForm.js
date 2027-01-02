// 予定を新しく作る・編集する画面です。Apple純正のカレンダーに並びと操作を合わせています。
// 新しく作るときは、上の切り替えで To Do も足せます。
import { h, select } from './dom.js';
import { confirmDialog } from './confirm.js';
import { confirmConflicts, notifySaved, removeEvent, saveChanges } from './eventSave.js';
import { errorContent, showNotice } from './notice.js';
import { data, writableCalendars } from '../data.js';
import { createEvent, getMaster } from '../google/calendar.js';
import { addTodo } from '../google/sheets.js';
import { alertOptions } from '../logic/alerts.js';
import { jstDate } from '../logic/time.js';
import { weekdayOf } from '../logic/recurrence.js';
import { readRepeat } from '../logic/series.js';
import { linkedTodoId } from '../logic/todoEvents.js';
import { groupNames, UNGROUPED } from '../logic/todoGroups.js';
import { newTodo } from '../logic/todoRows.js';
import { defaultValues, eventToValues, validateValues, valuesToBody } from '../logic/eventBody.js';

const DRAFT_KEY = 'cs.draft';
const WEEKDAY_LABELS = [['MO', '月'], ['TU', '火'], ['WE', '水'], ['TH', '木'], ['FR', '金'], ['SA', '土'], ['SU', '日']];

/** ログインし直したあとなどに、入力の途中だった画面を元に戻します。 */
export function restoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (draft) openEventForm(draft);
  } catch {
    localStorage.removeItem(DRAFT_KEY);
  }
}

/** 1行分です。見出しを左、入力欄を右に置きます。 */
const row = (label, ...controls) => h('label', { class: 'form-row' }, h('span', {}, label), controls);
const card = (...rows) => h('div', { class: 'form-card' }, rows);

/** event を渡すと変更、渡さなければ新規作成になります。values・todo・kind は下書きから戻すときに使います。 */
export function openEventForm({ start, end, event, values: draftValues, todo = { due: '', group: '' }, kind = 'event' } = {}) {
  const calendars = writableCalendars();
  const values = draftValues ?? (event ? eventToValues(event) : { ...defaultValues({ start, end }), calendarId: calendars[0]?.id ?? 'primary' });
  let dirty = Boolean(draftValues);

  const saveDraft = () => localStorage.setItem(DRAFT_KEY, JSON.stringify({ event, values, todo, kind }));
  const changed = () => { dirty = true; saveDraft(); };
  const close = () => { localStorage.removeItem(DRAFT_KEY); dialog.close(); };
  const askClose = async () => {
    if (!dirty || (await confirmDialog('入力した内容を捨てて閉じますか？', { ok: '捨てる', cancel: '入力に戻る', danger: true }))) close();
  };

  // --- 入力欄 ---
  const bind = (key, props) => h(props.tag ?? 'input', {
    ...props, tag: undefined, value: values[key], oninput: (e) => { values[key] = e.target.value; changed(); syncSave(); },
  });
  // Enter（iPhoneの「完了」）では保存せず、キーボードを閉じるだけにします。日時を決める前の誤保存を防ぐためです。
  const onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    e.target.blur();
  };
  const title = bind('title', { onkeydown, type: 'text', placeholder: 'タイトル', 'aria-label': 'タイトル', autocomplete: 'off', enterKeyHint: 'done' });
  const location = bind('location', { onkeydown, type: 'text', placeholder: '場所', 'aria-label': '場所', autocomplete: 'off' });
  const memo = bind('memo', { tag: 'textarea', rows: 4, placeholder: 'メモ', 'aria-label': 'メモ' });
  const inputs = {
    startDate: h('input', { type: 'date', 'aria-label': '開始日' }),
    startTime: h('input', { type: 'time', 'aria-label': '開始時刻' }),
    endDate: h('input', { type: 'date', 'aria-label': '終了日' }),
    endTime: h('input', { type: 'time', 'aria-label': '終了時刻' }),
  };
  for (const [key, input] of Object.entries(inputs)) {
    input.addEventListener('change', () => { changeTime(key, input.value); changed(); });
  }
  const allDay = h('input', { type: 'checkbox', checked: values.allDay, onchange: () => {
    values.allDay = allDay.checked;
    // 終日の予定は「一日中ふさがる」とは限らないため、Googleと同じく「空き」を初期値にします。
    if (!event) values.free = values.allDay;
    changed();
    sync();
  } });
  const free = h('input', { type: 'checkbox', onchange: () => { values.free = free.checked; changed(); } });
  const calendar = select(calendars.map((c) => [c.id, c.primary ? 'メイン' : c.name]), values.calendarId, {
    onchange: () => { values.calendarId = calendar.value; changed(); syncAlert(); },
  });
  const alert = h('select', { onchange: () => { values.alert = alert.value; changed(); } });
  const due = h('input', { type: 'date', value: todo.due, onchange: () => { todo.due = due.value; changed(); } });
  const group = select([['', UNGROUPED], ...groupNames(data.groups, data.todos ?? []).map((name) => [name, name])], todo.group, {
    onchange: () => { todo.group = group.value; changed(); },
  });
  // To Doと結び付いた予定は、完了の印が付く先が1つに決まるよう、繰り返しにはしません。
  const repeat = event && linkedTodoId(event) ? null : repeatFields(values, changed);
  if (event?.recurringEventId) loadRepeat();

  /** 繰り返しの決まりは元の予定だけが持っているので、変更画面を開いてから読みます。 */
  async function loadRepeat() {
    if (values.repeat.touched) return;
    repeat.wait('繰り返しの内容を読み込んでいます…');
    try {
      const current = readRepeat(await getMaster(event));
      if (!current) {
        repeat.wait('この繰り返しの決まりは、アプリでは変えられません。Googleカレンダーで変更してください。');
        return;
      }
      Object.assign(values.repeat, current);
      repeat.ready();
    } catch {
      repeat.wait('繰り返しの内容を読み込めませんでした。ほかの項目は変更できます。');
    }
  }

  /** 開始を動かしたら、長さを保ったまま終了も動かします。 */
  function changeTime(key, value) {
    const before = { ...values };
    values[key] = value;
    const isComplete = (v) => v.startDate && v.startTime && v.endDate && v.endTime;
    if (key.startsWith('start') && isComplete(before) && isComplete(values)) {
      const at = (v, side) => jstDate(v[`${side}Date`], v[`${side}Time`]);
      const length = at(before, 'end') - at(before, 'start');
      const moved = defaultValues({ start: at(values, 'start'), end: new Date(at(values, 'start').getTime() + length) });
      Object.assign(values, { endDate: moved.endDate, endTime: moved.endTime });
    }
    if (key === 'startDate' && value) repeat?.startDateChanged(before.startDate);
    sync();
  }

  function sync() {
    for (const [key, input] of Object.entries(inputs)) input.value = values[key];
    inputs.startTime.hidden = values.allDay;
    inputs.endTime.hidden = values.allDay;
    free.checked = values.free;
    repeat?.sync();
    syncAlert();
  }

  /** 終日かどうかと、カレンダーの標準の通知に合わせて、通知の選択肢を作り直します。 */
  function syncAlert() {
    const defaults = data.calendars.find(({ id }) => id === values.calendarId)?.defaultReminders;
    const options = alertOptions({ allDay: values.allDay, defaults });
    if (values.alert === 'keep') options.unshift(['keep', '今の設定のまま']);
    // 時間つきと終日では選べる通知が違うため、合わなくなったら標準に戻します。
    if (!options.some(([value]) => value === values.alert)) values.alert = 'default';
    alert.replaceChildren(...options.map(([value, label]) => h('option', { value, selected: value === values.alert }, label)));
  }

  /** タイトルが空の間は保存できません。 */
  function syncSave() {
    saveButton.disabled = busy || !values.title.trim();
  }

  function setKind(next) {
    kind = next;
    syncKind();
    saveDraft();
  }

  function syncKind() {
    const isTodo = kind === 'todo';
    eventParts.forEach((part) => { part.hidden = isTodo; });
    todoParts.forEach((part) => { part.hidden = !isTodo; });
    kindButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)));
    showError();
  }

  // --- 保存と削除 ---
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const showError = (...content) => {
    errorBox.replaceChildren(...content);
    errorBox.hidden = content.length === 0;
  };
  let busy = false;
  const closeButton = h('button', { type: 'button', class: 'form-icon', 'aria-label': 'やめる', onclick: askClose }, '✕');
  const saveButton = h('button', { type: 'submit', class: 'form-icon primary', 'aria-label': '保存' }, '✓');
  const removeButton = event && h('button', { type: 'button', class: 'form-remove danger', onclick: () => run(() => removeEvent(event)) }, '予定を削除');
  const kindButtons = event ? [] : [['event', '予定'], ['todo', 'To Do']].map(([value, label]) =>
    h('button', { type: 'button', 'data-kind': value, onclick: () => setKind(value) }, label));

  /** 通信中はボタンを押せなくし、失敗したら入力を残したまま理由を表示します。 */
  async function run(action) {
    showError();
    setBusy(true);
    try {
      if (await action()) {
        close();
        const isTodo = kind === 'todo';
        // 予定の画面には出ないので、To Doに入ったことを知らせます。
        Promise.resolve(notifySaved()).then(() => { if (isTodo) noticeAdded(values.title.trim()); });
      }
    } catch (error) {
      showError(...errorContent(error, saveDraft));
    } finally {
      setBusy(false);
    }
  }

  function setBusy(next) {
    busy = next;
    for (const button of [closeButton, removeButton, ...kindButtons]) if (button) button.disabled = busy;
    syncSave();
  }

  async function save() {
    if (kind === 'todo') {
      await addTodo(newTodo(values.title.trim(), { due: todo.due || null, memo: values.memo, group: todo.group }));
      return true;
    }
    // 繰り返しの欄を触っていなければ、繰り返しの内容は調べず、変更もしません。
    const checked = event && !values.repeat.touched ? { ...values, repeat: { on: false } } : values;
    const problem = validateValues(checked);
    if (problem) {
      showError(problem);
      return false;
    }
    if (event) return saveChanges(event, values);
    if (!(await confirmConflicts(values, null, 'this'))) return false;
    await createEvent(values.calendarId, valuesToBody(values));
    return true;
  }

  const locationRow = h('div', { class: 'form-row' }, location);
  const eventParts = [
    locationRow,
    card(
      row('終日', allDay),
      h('div', { class: 'form-row' }, h('span', {}, '開始'), inputs.startDate, inputs.startTime),
      h('div', { class: 'form-row' }, h('span', {}, '終了'), inputs.endDate, inputs.endTime)),
    repeat?.element,
    !event && calendars.length > 1 && card(row('カレンダー', calendar)),
    h('div', {}, card(row('通知', alert)), h('p', { class: 'hint form-hint' }, 'Googleカレンダーのアプリなどから届きます。')),
    card(row('予定なし（空き）として扱う', free)),
  ].filter(Boolean);
  const todoParts = [card(row('期限', due), row('分類', group))];
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); if (!saveButton.disabled) run(save); } },
    h('div', { class: 'form-head' },
      h('div', { class: 'form-bar' }, closeButton, h('h2', {}, event ? '予定を編集' : '新規'), saveButton),
      !event && h('div', { class: 'switcher', role: 'group', 'aria-label': '作るもの' }, kindButtons),
      errorBox),
    card(h('div', { class: 'form-row' }, title), locationRow),
    eventParts.slice(1),
    todoParts,
    card(h('div', { class: 'form-row' }, memo)),
    removeButton);
  const dialog = h('dialog', { class: 'sheet event-form', 'aria-label': event ? '予定を編集' : '新規', onclose: () => dialog.remove(), oncancel: (e) => { e.preventDefault(); askClose(); } }, form);
  sync();
  syncKind();
  syncSave();
  document.body.append(dialog);
  dialog.showModal();
  // 新しく作るときは、すぐタイトルを打てるようにします。
  if (!event) title.focus();
}

/** To Doに足したことを知らせます。読み込みの失敗などを知らせている間は、上書きしません。 */
function noticeAdded(title) {
  const box = document.getElementById('notice');
  if (!box.hidden) return;
  const text = h('span', { role: 'status' }, `To Doに「${title}」を追加しました`);
  showNotice(text);
  setTimeout(() => { if (text.isConnected) showNotice(); }, 4000);
}

/** 繰り返しの設定欄です。 */
function repeatFields(values, changed) {
  const { repeat } = values;
  const update = (changes) => { Object.assign(repeat, changes, { touched: true }); changed(); sync(); };

  const freq = select([['', 'しない'], ['DAILY', '毎日'], ['WEEKLY', '毎週'], ['MONTHLY', '毎月（同じ日付）']], '', {
    onchange: () => update(freq.value ? { on: true, freq: freq.value } : { on: false }),
  });
  const days = WEEKDAY_LABELS.map(([code, label]) => h('button', {
    type: 'button',
    class: 'chip',
    onclick: () => update({ byDay: toggleDay(repeat.byDay, code) }),
  }, label));
  const dayRow = h('div', { class: 'chips', role: 'group', 'aria-label': '繰り返す曜日' }, days);
  const endType = select([['until', '終わる日を決める'], ['count', '回数を決める']], repeat.endType, {
    onchange: () => update({ endType: endType.value }),
  });
  // うっかり終わりの無い予定を作らないよう、もともと終わりの無い予定を直すときだけ選べます。
  const offerForever = () => { if (repeat.endType === 'none') endType.prepend(h('option', { value: 'none' }, 'ずっと続く')); };
  offerForever();
  const until = h('input', { type: 'date', 'aria-label': '終わる日', onchange: () => update({ until: until.value }) });
  const count = h('input', { type: 'number', min: 1, max: 365, inputMode: 'numeric', 'aria-label': '回数', onchange: () => update({ count: Number(count.value) }) });
  const hint = h('p', { class: 'hint' }, 'この日付が無い月は飛ばされます。');
  const untilRow = row('終わる日', until);
  const countRow = row('回数', count);
  const details = h('div', { class: 'repeat' }, dayRow, hint, row('終わり', endType), untilRow, countRow);

  function sync() {
    details.hidden = !repeat.on;
    dayRow.hidden = repeat.freq !== 'WEEKLY';
    hint.hidden = repeat.freq !== 'MONTHLY' || Number(values.startDate.slice(8)) <= 28;
    WEEKDAY_LABELS.forEach(([code], i) => days[i].setAttribute('aria-pressed', repeat.byDay.includes(code)));
    freq.value = repeat.on ? repeat.freq : '';
    endType.value = repeat.endType;
    until.value = repeat.until;
    untilRow.hidden = repeat.endType !== 'until';
    count.value = repeat.count;
    countRow.hidden = repeat.endType !== 'count';
  }

  const note = h('p', { class: 'hint repeat-note', hidden: true });
  const fields = h('div', {}, row('繰り返し', freq), details);
  return {
    element: card(note, fields),
    sync,
    /** 読み込み中や、変えられない繰り返しのときに、入力欄の代わりに説明を出します。 */
    wait(text) {
      note.textContent = text;
      note.hidden = false;
      fields.hidden = true;
    },
    ready() {
      note.hidden = true;
      fields.hidden = false;
      offerForever();
      sync();
    },
    /** 曜日をまだ選び直していなければ、開始日の曜日に合わせて動かします。 */
    startDateChanged(oldDate) {
      if (repeat.byDay.length === 1 && oldDate && repeat.byDay[0] === weekdayOf(oldDate)) {
        repeat.byDay = [weekdayOf(values.startDate)];
      }
    },
  };
}

/** 曜日の選択を切り替えます。Googleに送る順番がばらばらにならないよう、月曜始まりに並べます。 */
function toggleDay(byDay, code) {
  const next = byDay.includes(code) ? byDay.filter((day) => day !== code) : [...byDay, code];
  return WEEKDAY_LABELS.map(([day]) => day).filter((day) => next.includes(day));
}
