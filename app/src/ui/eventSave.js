// 予定の変更と削除です。変更画面とドラッグのどちらからも、同じ確認を通って保存します。
import { chooseDialog, confirmDialog } from './confirm.js';
import { formatDayHeader, formatEventTime } from './format.js';
import { data } from '../data.js';
import { deleteEvent, deleteFuture, listEvents, loadSeries, updateEvent, updateFuture } from '../google/calendar.js';
import { candidateRanges, changedFields, ruleOf } from '../logic/eventBody.js';
import { conflictsWith } from '../logic/overlap.js';
import { changedLater, differsFromSeries, isFirst, slotOf } from '../logic/series.js';
import { toRange, toYmd, jstDate, addDays } from '../logic/time.js';

const SERIES_CHECK_DAYS = 90;
const nameOf = (event) => `「${event.summary || '（タイトルなし）'}」`;

let afterSave = () => {};
/** 保存や削除のあとに呼ぶ処理（一覧の読み込み直し）を登録します。 */
export const onEventSaved = (callback) => { afterSave = callback; };
export const notifySaved = () => afterSave();

/** 変わった項目だけを保存します。やめた場合は何もせず false を返します。 */
export async function saveChanges(event, values, cancel = '入力に戻る') {
  const { touched, on } = values.repeat;
  const isSeries = Boolean(event.recurringEventId);
  // undefined は「繰り返しはそのまま」、null は「繰り返しをやめる」です。
  const repeat = touched && (on || isSeries) ? (on ? ruleOf(values) : null) : undefined;
  const patch = changedFields(event, values);
  if (!Object.keys(patch).length && repeat === undefined) return true;

  const scope = isSeries ? await chooseSaveScope(repeat !== undefined) : 'this';
  if (!scope) return false;
  const series = scope === 'future' ? await loadSeries(event.calendarId, event.id) : null;
  if (series && !(await confirmOverwrite(series, patch, repeat, cancel))) return false;

  const timeChanged = patch.start || patch.transparency || repeat;
  if (timeChanged) {
    const target = repeat ? values : { ...values, repeat: { on: false } };
    if (!(await confirmConflicts(target, event, scope, cancel))) return false;
  }
  if (series) await updateFuture(event.calendarId, series, patch, repeat);
  else await updateEvent(event.calendarId, event.id, repeat ? { ...changedFields(event, values, { withTimes: true }), recurrence: [repeat] } : patch);
  return true;
}

/** 繰り返しの内容そのものは1回分だけ変えることができないため、その場合は「今後」だけを出します。 */
function chooseSaveScope(futureOnly) {
  return chooseDialog('これは繰り返しの予定です。', [
    !futureOnly && { label: 'この予定のみ保存', value: 'this' },
    { label: '今後の予定も保存', value: 'future' },
  ].filter(Boolean));
}

/** 個別に変えてあった回が上書きされるときは、先に知らせます。 */
async function confirmOverwrite(series, patch, repeat, cancel) {
  const { instance, master } = series;
  const isCustom = differsFromSeries(instance, master);
  // 最初の回の名前などだけを直すときは予定を分けないので、個別に変えた回も残ります。
  if (!patch.start && repeat === undefined && isFirst(series) && !isCustom) return true;
  const later = changedLater(series);
  const lines = [];
  if (isCustom) lines.push('この回は、ほかの回と違う内容に変えてあります。今後の予定も、この回と同じ内容になります。');
  if (later.length) {
    const days = later.slice(0, 3).map((event) => formatDayHeader(toRange(event).start)).join('、');
    lines.push(`個別に変えてある回（${days}${later.length > 3 ? ` ほか${later.length - 3}件` : ''}）も、新しい内容にそろいます。`);
  }
  return !lines.length || confirmDialog(lines.join('\n'), { ok: 'それでも保存', cancel });
}

/** 確かめてから削除します。やめた場合は false を返します。 */
export async function removeEvent(event) {
  if (!event.recurringEventId) {
    if (!(await confirmDialog(`${nameOf(event)}を削除します。よろしいですか？`, { ok: '予定を削除', danger: true }))) return false;
    await deleteEvent(event.calendarId, event.id);
    return true;
  }
  const scope = await chooseDialog(`${nameOf(event)}を削除します。よろしいですか？\nこれは繰り返しの予定です。`, [
    { label: 'この予定のみを削除', value: 'this', kind: 'danger' },
    { label: '今後のすべての予定を削除', value: 'future', kind: 'danger' },
  ]);
  if (!scope) return false;
  await (scope === 'future' ? deleteFuture : deleteEvent)(event.calendarId, event.id);
  return true;
}

/** 重なる予定があれば知らせ、それでも保存するかを確かめます。保存してよければ true です。 */
export async function confirmConflicts(values, event, scope, cancel = '入力に戻る') {
  if (values.free) return true;
  let ranges = candidateRanges(values);
  let others;
  // 「今後」で置き換わる回は、自分自身なので重なりに数えません。
  const isReplaced = (e) => (scope === 'future'
    ? e.recurringEventId === event.recurringEventId && slotOf(e) >= slotOf(event)
    : e.id === event?.id);
  if (scope === 'future' && !values.repeat.on) {
    // この先の各回を、選んだ回と同じだけずらした場合の重なりを調べます。
    const from = [toYmd(new Date()), slotOf(event), values.startDate].sort().at(-1);
    const upcoming = await listEvents(jstDate(addDays(from, -7)), jstDate(addDays(from, SERIES_CHECK_DAYS)), data.calendars);
    const shift = ranges[0].start - toRange(event).start;
    const length = ranges[0].end - ranges[0].start;
    ranges = upcoming.filter((e) => isReplaced(e) && toYmd(toRange(e).start) >= toYmd(new Date())).map((e) => {
      const start = new Date(toRange(e).start.getTime() + shift);
      return { start, end: new Date(start.getTime() + length) };
    });
    others = upcoming.filter((e) => !isReplaced(e));
  } else {
    const all = await listEvents(ranges[0].start, ranges.at(-1).end, data.calendars);
    others = all.filter((e) => !isReplaced(e));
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
