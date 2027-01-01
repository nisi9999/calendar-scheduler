// 画面に出すデータの置き場所です。
// 最後に読んだ内容を端末にも残し、次に開いたときや圏外のときにすぐ表示できるようにします。
import { listCalendars, listEvents, listLinkedEvents, findNotedEvents } from './google/calendar.js';
import { readGroups, readTodos } from './google/sheets.js';
import { jstDate, toYmd, addDays } from './logic/time.js';
import { covers } from './logic/calendarRange.js';

const CACHE_KEY = 'cs.cache';
export const AGENDA_DAYS = 14;
const LINKED_PAST_DAYS = 30;

const empty = { calendars: [], events: null, todos: null, groups: [], linked: null, loadedAt: null };
export const data = { ...empty, ...readCache() };

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) ?? {};
  } catch {
    return {};
  }
}

export function saveCache() {
  localStorage.setItem(CACHE_KEY, JSON.stringify(data));
}

export function clearData() {
  Object.assign(data, empty);
  localStorage.removeItem(CACHE_KEY);
  ranges.clear();
  loading.clear();
}

/** 今日から2週間の予定を読み込みます。 */
export async function loadEvents() {
  const calendars = await listCalendars();
  const today = toYmd(new Date());
  const events = await listEvents(jstDate(today), jstDate(addDays(today, AGENDA_DAYS)), calendars);
  Object.assign(data, { calendars, events, loadedAt: Date.now() });
  saveCache();
}

// 2週間より外の予定は、見た期間ごとにメモリ上にだけ覚えます。
const ranges = new Map(); // 期間 → 予定
const loading = new Map(); // 期間 → 読み込み中のPromise
const keyOf = ({ from, days }) => `${from}/${days}`;

/** その期間が、いつも読み込んでいる2週間分に収まるかどうかです。 */
function isInAgenda(range) {
  // まだ一度も読めていなければ、これから読む「今日から」で考えます。
  const start = toYmd(data.events ? new Date(data.loadedAt) : new Date());
  return covers(start, AGENDA_DAYS, range);
}

/** その期間の予定を返します。まだ読めていなければ null です。 */
export function eventsIn(range) {
  return isInAgenda(range) ? data.events : ranges.get(keyOf(range)) ?? null;
}

/** まだ読んでいない期間なら読み込みます。 */
export async function loadRange(range) {
  const key = keyOf(range);
  if (isInAgenda(range) || ranges.has(key)) return;
  await (loading.get(key) ?? fetchRange(range));
}

/** 覚えている期間を忘れて、今見ている期間（無ければ null）だけを読み直します。 */
export async function reloadRange(range) {
  const key = range && keyOf(range);
  for (const old of [...ranges.keys()]) if (old !== key) ranges.delete(old);
  loading.clear();
  if (range && !isInAgenda(range)) await fetchRange(range);
}

function fetchRange(range) {
  const key = keyOf(range);
  const request = listEvents(jstDate(range.from), jstDate(addDays(range.from, range.days)), data.calendars)
    // 後から始まった読み込みがあれば、こちらの古い結果は使いません。
    .then((events) => { if (loading.get(key) === request) ranges.set(key, events); })
    .finally(() => { if (loading.get(key) === request) loading.delete(key); });
  loading.set(key, request);
  return request;
}

/** To Doと結び付いた予定を、期間に関係なく読み込みます。 */
export async function loadLinked() {
  const from = jstDate(addDays(toYmd(new Date()), -LINKED_PAST_DAYS));
  const lists = await Promise.all(writableCalendars().map(({ id }) => listLinkedEvents(id, from)));
  data.linked = lists.flat();
  saveCache();
}

/** Claudeが説明欄にTo Doの印を書いた予定を探します。 */
export async function loadNoted() {
  const from = jstDate(addDays(toYmd(new Date()), -LINKED_PAST_DAYS));
  const lists = await Promise.all(writableCalendars().map(({ id }) => findNotedEvents(id, from)));
  return lists.flat();
}

export async function loadTodos() {
  const [todos, groups] = await Promise.all([readTodos(), readGroups()]);
  Object.assign(data, { todos, groups });
  saveCache();
}

/** メインのカレンダーのidは、本人のメールアドレスと同じです。 */
export const selfEmail = () => data.calendars.find((calendar) => calendar.primary)?.id;

/** 予定を書き込めるカレンダー（メインと「仕事」）です。メインを先頭にします。 */
export const writableCalendars = () =>
  data.calendars
    .filter(({ primary, name, accessRole }) => (primary || name === '仕事') && ['owner', 'writer'].includes(accessRole))
    .sort((a, b) => Number(b.primary) - Number(a.primary));
