// 「予定を入れる」画面の入力値と、Googleカレンダーの予定データを相互に変換します。
import { toRange, toYmd, toHm, jstDate, addDays } from './time.js';
import { readAlert, toReminders } from './alerts.js';
import { buildRRule, expandDates, weekdayOf } from './recurrence.js';

const HOUR = 60 * 60 * 1000;

/** 新しく予定を入れるときの初期値です。日時の指定が無ければ、次のちょうどの時刻から1時間にします。 */
export function defaultValues({ start, end } = {}, now = new Date()) {
  const from = start ?? new Date(Math.ceil(now.getTime() / HOUR) * HOUR);
  const to = end ?? new Date(from.getTime() + HOUR);
  const startDate = toYmd(from);
  return {
    title: '', allDay: false,
    startDate, startTime: toHm(from), endDate: toYmd(to), endTime: toHm(to),
    location: '', memo: '', free: false, calendarId: '', alert: 'default',
    repeat: {
      on: false, freq: 'WEEKLY', byDay: [weekdayOf(startDate)],
      endType: 'until', until: addDays(startDate, 90), count: 10,
    },
  };
}

/** その日の、今から見て次のちょうどの時刻を返します。翌日にずれる23時台は、その日の23時にします。 */
export function nextHourOn(ymd, now = new Date()) {
  const next = new Date(Math.ceil(now.getTime() / HOUR) * HOUR);
  return jstDate(ymd, toYmd(next) === toYmd(now) ? toHm(next) : '23:00');
}

/** 既にある予定を、画面の入力値に直します。 */
export function eventToValues(event) {
  const { start, end } = toRange(event);
  const allDay = Boolean(event.start.date);
  return {
    ...defaultValues({ start, end }),
    title: event.summary ?? '',
    allDay,
    // 終日予定の終了日は「最終日の翌日」なので、画面では1日戻して見せます。
    ...(allDay && { startTime: '09:00', endTime: '10:00', endDate: addDays(event.end.date, -1) }),
    location: event.location ?? '',
    memo: event.description ?? '',
    free: event.transparency === 'transparent',
    calendarId: event.calendarId,
    alert: readAlert(event),
  };
}

/** 入力に問題があれば、その内容を伝える文を返します。問題が無ければ null です。 */
export function validateValues(values) {
  const { title, allDay, startDate, startTime, endDate, endTime, repeat } = values;
  if (!title.trim()) return 'タイトルを入れてください';
  if (!startDate || !endDate) return '日付を入れてください';
  if (!allDay && (!startTime || !endTime)) return '時刻を入れてください';
  const { start, end } = toRange(toTimes(values));
  if (end <= start) return '終了は開始より後にしてください';
  if (!repeat.on) return null;

  if (repeat.freq === 'WEEKLY') {
    if (!repeat.byDay.length) return '繰り返す曜日を選んでください';
    if (!repeat.byDay.includes(weekdayOf(startDate))) return '開始日の曜日が、繰り返す曜日に入っていません';
  }
  if (repeat.endType === 'until') {
    if (!repeat.until || repeat.until < startDate) return '繰り返しの終わりの日は、開始日以降にしてください';
  } else if (repeat.endType === 'count' && (!Number.isInteger(repeat.count) || repeat.count < 1 || repeat.count > 365)) {
    return '繰り返しの回数は1〜365で入れてください';
  }
  return null;
}

/** 新しい予定としてGoogleに送る内容を作ります。 */
export function valuesToBody(values) {
  const body = {
    summary: values.title.trim(),
    location: values.location,
    description: values.memo,
    transparency: values.free ? 'transparent' : 'opaque',
    ...toTimes(values),
  };
  if (values.alert && values.alert !== 'default') body.reminders = toReminders(values.alert);
  if (values.repeat.on) body.recurrence = [ruleOf(values)];
  return body;
}

/** 画面の繰り返し設定を、Googleに送る形にします。 */
export const ruleOf = ({ repeat, allDay }) => buildRRule({ ...toRule(repeat), allDay });

/**
 * 元の予定から変わった項目だけを取り出します。
 * メモにはGoogle側で付けた書式が入っていることがあるため、触っていない項目は送りません。
 */
export function changedFields(event, values, { withTimes = false } = {}) {
  const before = valuesToBody(eventToValues(event));
  const after = valuesToBody({ ...values, repeat: { on: false } });
  const same = (key) => JSON.stringify(before[key]) === JSON.stringify(after[key]);
  const patch = {};
  for (const key of ['summary', 'location', 'description', 'transparency']) {
    if (!same(key)) patch[key] = after[key];
  }
  if (values.alert && values.alert !== readAlert(event)) patch.reminders = toReminders(values.alert);
  // 開始と終了は必ず組で送り、片方だけ変わって前後が逆になるのを防ぎます。
  // 繰り返しを付けるときは、時刻の基準（日本時間）も必要なので、変わっていなくても送ります。
  if (withTimes || !same('start') || !same('end')) Object.assign(patch, { start: after.start, end: after.end });
  return patch;
}

/** 重なりを調べる時間の範囲です。繰り返しの場合はすべての回を返します。 */
export function candidateRanges(values) {
  const first = toRange(toTimes(values));
  if (!values.repeat.on) return [first];
  return expandDates(toRule(values.repeat), values.startDate).map((ymd) => {
    const shift = jstDate(ymd) - jstDate(values.startDate);
    return { start: new Date(first.start.getTime() + shift), end: new Date(first.end.getTime() + shift) };
  });
}

function toTimes({ allDay, startDate, startTime, endDate, endTime }) {
  if (allDay) return { start: { date: startDate }, end: { date: addDays(endDate, 1) } };
  const time = (ymd, hm) => ({ dateTime: `${ymd}T${hm}:00+09:00`, timeZone: 'Asia/Tokyo' });
  return { start: time(startDate, startTime), end: time(endDate, endTime) };
}

/** 画面の繰り返し設定から、選ばれているものだけを取り出します。 */
function toRule({ freq, byDay, endType, until, count }) {
  return {
    freq,
    ...(freq === 'WEEKLY' && { byDay }),
    ...(endType === 'until' && { until }),
    ...(endType === 'count' && { count }),
    ...(endType === 'none' && { forever: true }),
  };
}
