// 繰り返し予定を「選んだ回より前」と「選んだ回から後」に分けるための計算です。
// Googleには「今後の予定も変更」という操作が無いため、前半を区切り、後半を新しい予定として作ります。
import { toRange, toYmd, toHm, addDays } from './time.js';
import { sameReminders } from './alerts.js';
import { expandDates, formatUntil, weekdayOf, WEEKDAYS } from './recurrence.js';

const TEXT_KEYS = ['summary', 'description', 'location', 'transparency'];
const COPIED_KEYS = ['colorId', 'visibility', 'extendedProperties', 'attendees', 'guestsCanInviteOthers', 'guestsCanModify', 'guestsCanSeeOtherGuests'];
const MAX_EXPAND_DAYS = 366 * 31; // 「毎月・365回」まで数えられる日数です。
const DAY = 24 * 60 * 60 * 1000;
const USE_GOOGLE = 'Googleカレンダーで変更してください';

/** その回が、もともと入っていた日です。個別に別の日へ移した回でも、元の日を返します。 */
export const slotOf = (instance) => toYmd(originalStart(instance));
const originalStart = (instance) => toRange({ start: instance.originalStartTime ?? instance.start, end: instance.end ?? instance.start ?? instance.originalStartTime }).start;

export const isFirst = ({ master, instance }) => slotOf(instance) === toYmd(toRange(master).start);

/** この回だけを個別に変えてあるかどうかです。 */
export function differsFromSeries(instance, master) {
  const length = (event) => toRange(event).end - toRange(event).start;
  return toRange(instance).start.getTime() !== originalStart(instance).getTime()
    || length(instance) !== length(master)
    || TEXT_KEYS.some((key) => (instance[key] ?? '') !== (master[key] ?? ''))
    || !sameReminders(instance.reminders ?? master.reminders, master.reminders);
}

/** 選んだ回より後で、個別に変えてある回を返します。 */
export function changedLater({ master, instance, instances }) {
  return instances.filter((other) => other.status !== 'cancelled' && slotOf(other) > slotOf(instance) && differsFromSeries(other, master));
}

/** 選んだ回の前の日までで終わる、繰り返しの決まりを作ります。 */
export function endBefore({ master, instance }) {
  const { rule, exdates } = parse(master);
  const until = formatUntil(addDays(slotOf(instance), -1), Boolean(master.start.date));
  return [format({ ...withoutEnd(rule), UNTIL: until }), ...exdates];
}

/**
 * 「今後の予定も保存」の中身を作ります。past は区切った過去の決まり（過去が無ければ null）、next は新しい予定です。
 * repeat は、繰り返しの内容を変えたときの決まりです。null なら繰り返しをやめ、undefined なら元のまま引き継ぎます。
 */
export function splitSeries({ master, instance, instances, patch, repeat }) {
  if (master.conferenceData || master.attachments?.length) throw new Error(`会議のリンクや添付ファイルが付いた繰り返し予定は、今後の分をまとめて変更できません。${USE_GOOGLE}`);
  const slot = slotOf(instance);
  const times = patch.start ? { start: patch.start, end: patch.end } : { start: sameKind(instance.start), end: sameKind(instance.end) };
  const next = { ...pick(master, COPIED_KEYS), ...pick({ ...instance, ...patch }, TEXT_KEYS), ...times };
  const reminders = patch.reminders ?? instance.reminders ?? master.reminders;
  if (reminders) next.reminders = reminders.useDefault ? { useDefault: true } : reminders;
  const past = isFirst({ master, instance }) ? null : endBefore({ master, instance });
  if (repeat === null) return { past, next };

  const { rule, exdates } = parse(master);
  const allDay = Boolean(times.start.date);
  const start = toRange(times).start;
  const days = Math.round((Date.parse(toYmd(start)) - Date.parse(slot)) / DAY);
  const keepsRule = repeat === undefined;
  const moved = keepsRule ? shiftRule(rule, slot, days) : null;
  const shiftDay = (ymd) => (moved?.moves(ymd) ? addDays(ymd, days) : ymd);

  const skipped = [...exdates.flatMap(readExdates), ...instances.filter((e) => e.status === 'cancelled').map(slotOf)]
    .filter((ymd) => ymd > slot).map(shiftDay);
  const line = keepsRule ? format({ ...moved.rule, ...nextEnd() }) : repeat;
  next.recurrence = [line, ...writeExdates([...new Set(skipped)].sort(), start, allDay)];
  return { past, next };

  /** 回数で終わる繰り返しは、残りの回数を数える代わりに、同じ最後の回の日付で終わらせます。 */
  function nextEnd() {
    const last = rule.UNTIL ? readYmd(rule.UNTIL) : rule.COUNT && instances.map(slotOf).concat(slot).sort().at(-1);
    if (!last) return {};
    const shifted = addDays(last, days);
    // 一部の曜日だけを前へ動かしたときに、動かしていない曜日の最後の回が消えないようにします。
    const until = rule.BYDAY?.includes(',') && shifted < last ? last : shifted;
    return { UNTIL: formatUntil(until, allDay) };
  }
}

/** 今の繰り返しを入力欄の値に直します。画面の入力欄では表せない繰り返しなら null です。 */
export function readRepeat(master) {
  let parsed;
  try { parsed = parse(master); } catch { return null; }
  const { FREQ, BYDAY, BYMONTHDAY, INTERVAL = '1', UNTIL, COUNT, WKST, ...others } = parsed.rule;
  const first = toYmd(toRange(master).start);
  const byDay = BYDAY?.split(',') ?? [weekdayOf(first)];
  const isSimple = ['DAILY', 'WEEKLY', 'MONTHLY'].includes(FREQ) && INTERVAL === '1' && !Object.keys(others).length
    && (!BYDAY || (FREQ === 'WEEKLY' && byDay.every((day) => WEEKDAYS.includes(day))))
    && (!BYMONTHDAY || (FREQ === 'MONTHLY' && Number(BYMONTHDAY) === Number(first.slice(8))));
  if (!isSimple) return null;
  const until = UNTIL ? readYmd(UNTIL) : COUNT && expandDates({ freq: FREQ, byDay, count: Number(COUNT) }, first, MAX_EXPAND_DAYS).at(-1);
  const inWeek = (day) => (WEEKDAYS.indexOf(day) + 6) % 7; // 月曜始まりに並べます。
  return { on: true, freq: FREQ, byDay: byDay.sort((a, b) => inWeek(a) - inWeek(b)), endType: until ? 'until' : 'none', ...(until && { until }) };
}

function parse(master) {
  const lines = master.recurrence ?? [];
  const rules = lines.filter((line) => line.startsWith('RRULE:'));
  const exdates = lines.filter((line) => line.startsWith('EXDATE'));
  const zone = master.start.timeZone;
  if (rules.length !== 1 || rules.length + exdates.length !== lines.length || (zone && zone !== 'Asia/Tokyo')) {
    throw new Error(`この繰り返しは特別な決まりで作られているため、今後の分をまとめて変更できません。${USE_GOOGLE}`);
  }
  return { rule: Object.fromEntries(rules[0].slice('RRULE:'.length).split(';').map((part) => part.split('='))), exdates };
}

const format = (rule) => `RRULE:${Object.entries(rule).map((pair) => pair.join('=')).join(';')}`;
const withoutEnd = ({ UNTIL, COUNT, ...rule }) => rule;

/** 日付を動かしたときの決まりです。moves は、その日の回も一緒に動くかどうかを返します。 */
function shiftRule(original, slot, days) {
  const rule = withoutEnd(original);
  if (!days) return { rule, moves: () => false };
  const { FREQ, BYDAY, BYMONTHDAY, INTERVAL, WKST, ...others } = rule;
  const to = addDays(slot, days);
  const isPlain = !Object.keys(others).length;
  if (isPlain && FREQ === 'WEEKLY' && !BYMONTHDAY && (!BYDAY || BYDAY.split(',').includes(weekdayOf(slot)))) {
    const byDay = BYDAY && [...new Set(BYDAY.split(',').map((day) => (day === weekdayOf(slot) ? weekdayOf(to) : day)))].join(',');
    return { rule: { ...rule, ...(byDay && { BYDAY: byDay }) }, moves: (ymd) => weekdayOf(ymd) === weekdayOf(slot) };
  }
  if (isPlain && FREQ === 'MONTHLY' && !BYDAY && (!BYMONTHDAY || BYMONTHDAY === String(Number(slot.slice(8))))) {
    return { rule: { ...rule, ...(BYMONTHDAY && { BYMONTHDAY: String(Number(to.slice(8))) }) }, moves: () => true };
  }
  if (isPlain && ['DAILY', 'YEARLY'].includes(FREQ) && !BYDAY && !BYMONTHDAY) return { rule, moves: () => true };
  throw new Error(`この繰り返しは、今後の分の日付をまとめて動かせません。「この予定のみ保存」を選ぶか、${USE_GOOGLE}`);
}

/** 「20270301T145959Z」や「20270301」を、日本時間の日付にします。 */
function readYmd(text) {
  const [, y, m, d, time] = text.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d{6})Z)?/);
  return time ? toYmd(new Date(`${y}-${m}-${d}T${time.replace(/(\d\d)(\d\d)(\d\d)/, '$1:$2:$3')}Z`)) : `${y}-${m}-${d}`;
}
const readExdates = (line) => line.slice(line.indexOf(':') + 1).split(',').map(readYmd);

function writeExdates(dates, start, allDay) {
  if (!dates.length) return [];
  const compact = dates.map((ymd) => ymd.replaceAll('-', ''));
  if (allDay) return [`EXDATE;VALUE=DATE:${compact.join(',')}`];
  const time = `${toHm(start).replace(':', '')}00`;
  return [`EXDATE;TZID=Asia/Tokyo:${compact.map((ymd) => `${ymd}T${time}`).join(',')}`];
}

const sameKind = (time) => (time.date ? { date: time.date } : { dateTime: time.dateTime, timeZone: 'Asia/Tokyo' });
const pick = (from, keys) => Object.fromEntries(keys.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]));
