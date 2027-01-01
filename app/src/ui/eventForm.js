// 「予定を入れる」「予定を変更する」画面です。
import { h, field, select } from './dom.js';
import { chooseDialog, confirmDialog } from './confirm.js';
import { errorContent } from './notice.js';
import { formatDayHeader, formatEventTime } from './format.js';
import { data, writableCalendars } from '../data.js';
import { createEvent, updateEvent, deleteEvent, listEvents } from '../google/calendar.js';
import { conflictsWith } from '../logic/overlap.js';
import { toRange, toYmd, jstDate, addDays } from '../logic/time.js';
import { weekdayOf } from '../logic/recurrence.js';
import {
  defaultValues, eventToValues, validateValues, valuesToBody, changedFields, candidateRanges,
} from '../logic/eventBody.js';

const DRAFT_KEY = 'cs.draft';
const WEEKDAY_LABELS = [['MO', '月'], ['TU', '火'], ['WE', '水'], ['TH', '木'], ['FR', '金'], ['SA', '土'], ['SU', '日']];
const SERIES_CHECK_DAYS = 90;

let afterSave = () => {};
/** 保存や削除のあとに呼ぶ処理（一覧の読み込み直し）を登録します。 */
export const onEventSaved = (callback) => { afterSave = callback; };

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
  const repeat = event ? null : repeatFields(values, changed);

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
    event && h('button', { type: 'button', class: 'danger', onclick: () => run(remove) }, '削除'),
    h('button', { type: 'button', onclick: askClose }, 'やめる'));

  /** 通信中はボタンを押せなくし、失敗したら入力を残したまま理由を表示します。 */
  async function run(action) {
    showError();
    const all = [...buttons.children];
    all.forEach((button) => { button.disabled = true; });
    try {
      if (await action()) {
        close();
        afterSave();
      }
    } catch (error) {
      showError(...errorContent(error, saveDraft));
    } finally {
      all.forEach((button) => { button.disabled = false; });
    }
  }

  async function save() {
    const problem = validateValues(values);
    if (problem) {
      showError(problem);
      return false;
    }
    if (!event) {
      if (!(await confirmConflicts(values, null, 'this'))) return false;
      await createEvent(values.calendarId, valuesToBody(values));
      return true;
    }
    const patch = changedFields(event, values);
    if (!Object.keys(patch).length) return true;
    const scope = await chooseScope(event, 'どの回を変更しますか？');
    if (!scope) return false;
    const timeChanged = patch.start || patch.transparency;
    if (timeChanged && !(await confirmConflicts(values, event, scope))) return false;
    await updateEvent(event.calendarId, event.id, patch, scope);
    return true;
  }

  async function remove() {
    const scope = await chooseScope(event, 'どの回を削除しますか？');
    if (!scope) return false;
    const target = scope === 'all' ? 'の、過去の分も含めたすべての回' : '';
    const message = `「${event.summary || '（タイトルなし）'}」${target}を削除します。よろしいですか？`;
    if (!(await confirmDialog(message, { ok: '削除する', danger: true }))) return false;
    await deleteEvent(event.calendarId, event.id, scope);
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
    event?.recurringEventId && h('p', { class: 'hint' }, '繰り返しの予定です。保存するときに、この回だけか、すべてかを選べます。'),
    errorBox,
    buttons);
  const dialog = h('dialog', { class: 'sheet', onclose: () => dialog.remove(), oncancel: (e) => { e.preventDefault(); askClose(); } }, form);
  sync();
  document.body.append(dialog);
  dialog.showModal();
}

/** 繰り返し予定なら範囲を選んでもらいます。1回だけの予定なら聞かずに 'this' を返します。 */
async function chooseScope(event, message) {
  if (!event.recurringEventId) return 'this';
  return chooseDialog(message, [{ label: 'この回だけ', value: 'this' }, { label: 'すべて', value: 'all' }]);
}

/** 重なる予定があれば知らせ、それでも保存するかを確かめます。保存してよければ true です。 */
export async function confirmConflicts(values, event, scope, cancel = '入力に戻る') {
  if (values.free) return true;
  let ranges = candidateRanges(values);
  let others;
  if (scope === 'all') {
    // 「すべて」の変更では、この先の各回を同じだけずらした場合の重なりを調べます。
    const today = toYmd(new Date());
    const upcoming = await listEvents(jstDate(today), jstDate(addDays(today, SERIES_CHECK_DAYS)), data.calendars);
    const isSameSeries = (e) => e.recurringEventId === event.recurringEventId;
    const shift = ranges[0].start - toRange(event).start;
    const length = ranges[0].end - ranges[0].start;
    ranges = upcoming.filter(isSameSeries).map((e) => {
      const start = new Date(toRange(e).start.getTime() + shift);
      return { start, end: new Date(start.getTime() + length) };
    });
    others = upcoming.filter((e) => !isSameSeries(e));
  } else {
    const all = await listEvents(ranges[0].start, ranges.at(-1).end, data.calendars);
    others = all.filter((e) => e.id !== event?.id);
  }
  const conflicts = [...new Set(ranges.flatMap((range) => conflictsWith(range, others)))];
  if (!conflicts.length) return true;

  const lines = conflicts.slice(0, 3).map((e) => {
    const { start } = toRange(e);
    return `・${formatDayHeader(start)} ${formatEventTime(e, toYmd(start))} ${e.summary || '（タイトルなし）'}`;
  });
  if (conflicts.length > 3) lines.push(`ほか${conflicts.length - 3}件`);
  return confirmDialog(`⚠ 同じ時間に予定があります。\n${lines.join('\n')}`, { ok: 'それでも保存', cancel });
}

/** 繰り返しの設定欄です。 */
function repeatFields(values, changed) {
  const { repeat } = values;
  const update = (changes) => { Object.assign(repeat, changes); changed(); sync(); };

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
    until.value = repeat.until;
    until.hidden = repeat.endType !== 'until';
    count.value = repeat.count;
    count.hidden = repeat.endType !== 'count';
  }

  return {
    element: h('div', {}, h('label', { class: 'switch' }, h('span', {}, '繰り返す'), on), details),
    sync,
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
