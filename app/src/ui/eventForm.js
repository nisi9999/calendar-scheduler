// 「予定を入れる」「予定を変更する」画面です。
import { h, field, select } from './dom.js';
import { confirmDialog } from './confirm.js';
import { confirmConflicts, notifySaved, removeEvent, saveChanges } from './eventSave.js';
import { errorContent } from './notice.js';
import { writableCalendars } from '../data.js';
import { createEvent, getMaster } from '../google/calendar.js';
import { jstDate } from '../logic/time.js';
import { weekdayOf } from '../logic/recurrence.js';
import { readRepeat } from '../logic/series.js';
import { linkedTodoId } from '../logic/todoEvents.js';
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

/** event を渡すと変更、渡さなければ新規作成になります。values は下書きから戻すときに使います。 */
export function openEventForm({ start, end, event, values: draftValues } = {}) {
  const calendars = writableCalendars();
  const values = draftValues ?? (event ? eventToValues(event) : { ...defaultValues({ start, end }), calendarId: calendars[0]?.id ?? 'primary' });
  let dirty = Boolean(draftValues);

  const saveDraft = () => localStorage.setItem(DRAFT_KEY, JSON.stringify({ event, values }));
  const changed = () => { dirty = true; saveDraft(); };
  const close = () => { localStorage.removeItem(DRAFT_KEY); dialog.close(); };
  const askClose = async () => {
    if (!dirty || (await confirmDialog('入力した内容を捨てて閉じますか？', { ok: '捨てる', cancel: '入力に戻る', danger: true }))) close();
  };

  // --- 入力欄 ---
  const bind = (key, props) => h(props.tag ?? 'input', {
    ...props, tag: undefined, value: values[key], oninput: (e) => { values[key] = e.target.value; changed(); },
  });
  // Enter（iPhoneの「完了」）では保存せず、キーボードを閉じるだけにします。日時を決める前の誤保存を防ぐためです。
  const onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    e.target.blur();
  };
  const title = bind('title', { onkeydown, type: 'text', placeholder: '例：ジム', autocomplete: 'off', enterKeyHint: 'done' });
  const location = bind('location', { onkeydown, type: 'text', autocomplete: 'off' });
  const memo = bind('memo', { tag: 'textarea', rows: 3 });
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
    onchange: () => { values.calendarId = calendar.value; changed(); },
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
  }

  // --- 保存と削除 ---
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const showError = (...content) => {
    errorBox.replaceChildren(...content);
    errorBox.hidden = content.length === 0;
    if (content.length) errorBox.scrollIntoView({ block: 'nearest' });
  };
  const buttons = h('div', { class: 'buttons' },
    h('button', { type: 'submit', class: 'primary' }, '保存'),
    event && h('button', { type: 'button', class: 'danger', onclick: () => run(() => removeEvent(event)) }, '削除'),
    h('button', { type: 'button', onclick: askClose }, 'やめる'));

  /** 通信中はボタンを押せなくし、失敗したら入力を残したまま理由を表示します。 */
  async function run(action) {
    showError();
    const all = [...buttons.children];
    all.forEach((button) => { button.disabled = true; });
    try {
      if (await action()) {
        close();
        notifySaved();
      }
    } catch (error) {
      showError(...errorContent(error, saveDraft));
    } finally {
      all.forEach((button) => { button.disabled = false; });
    }
  }

  async function save() {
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

  const form = h('form', { onsubmit: (e) => { e.preventDefault(); run(save); } },
    h('h2', {}, event ? '予定を変更する' : '予定を入れる'),
    field('タイトル', title),
    h('label', { class: 'switch' }, h('span', {}, '終日'), allDay),
    h('div', { class: 'field' }, h('span', {}, '開始'), h('div', { class: 'pair' }, inputs.startDate, inputs.startTime)),
    h('div', { class: 'field' }, h('span', {}, '終了'), h('div', { class: 'pair' }, inputs.endDate, inputs.endTime)),
    repeat?.element,
    field('場所', location),
    field('メモ', memo),
    !event && calendars.length > 1 && field('カレンダー', calendar),
    h('label', { class: 'switch' }, h('span', {}, '予定なし（空き）として扱う'), free),
    errorBox,
    buttons);
  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove(), oncancel: (e) => { e.preventDefault(); askClose(); } }, form);
  sync();
  document.body.append(dialog);
  dialog.showModal();
}

/** 繰り返しの設定欄です。 */
function repeatFields(values, changed) {
  const { repeat } = values;
  const update = (changes) => { Object.assign(repeat, changes, { touched: true }); changed(); sync(); };

  const on = h('input', { type: 'checkbox', onchange: () => update({ on: on.checked }) });
  const freq = select([['DAILY', '毎日'], ['WEEKLY', '毎週'], ['MONTHLY', '毎月（同じ日付）']], repeat.freq, {
    onchange: () => update({ freq: freq.value }),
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
  const details = h('div', { class: 'repeat' }, field('パターン', freq), dayRow, hint, field('終わり', endType), until, count);

  function sync() {
    on.checked = repeat.on;
    details.hidden = !repeat.on;
    dayRow.hidden = repeat.freq !== 'WEEKLY';
    hint.hidden = repeat.freq !== 'MONTHLY' || Number(values.startDate.slice(8)) <= 28;
    WEEKDAY_LABELS.forEach(([code], i) => days[i].setAttribute('aria-pressed', repeat.byDay.includes(code)));
    freq.value = repeat.freq;
    endType.value = repeat.endType;
    until.value = repeat.until;
    until.hidden = repeat.endType !== 'until';
    count.value = repeat.count;
    count.hidden = repeat.endType !== 'count';
  }

  const note = h('p', { class: 'hint repeat-note', hidden: true });
  const fields = h('div', {}, h('label', { class: 'switch' }, h('span', {}, '繰り返す'), on), details);
  return {
    element: h('div', {}, note, fields),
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
