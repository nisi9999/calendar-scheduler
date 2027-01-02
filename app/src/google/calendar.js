// Googleカレンダーの読み書きです。
import { CALENDAR_API } from '../config.js';
import { googleJson } from './api.js';
import { TODO_KEY, LINKED_KEY } from '../logic/todoEvents.js';
import { differsFromSeries, endBefore, isFirst, slotOf, splitSeries } from '../logic/series.js';
import { toRange, jstDate, addDays } from '../logic/time.js';

const eventsUrl = (calendarId) => `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`;
// 変更や削除で誰かにメールが飛ばないよう、書き込みには必ずこの指定を付けます。
const writeUrl = (calendarId, eventId) =>
  `${eventsUrl(calendarId)}${eventId ? `/${encodeURIComponent(eventId)}` : ''}?sendUpdates=none`;

/** 結果が複数ページに分かれていても、最後まで読んでまとめます。 */
async function listAll(url, params = {}) {
  const items = [];
  let pageToken;
  do {
    const query = new URLSearchParams({ ...params, ...(pageToken && { pageToken }) });
    const page = await googleJson(`${url}?${query}`);
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

export async function listCalendars() {
  const items = await listAll(`${CALENDAR_API}/users/me/calendarList`);
  return items.map((item) => ({
    id: item.id,
    name: item.summaryOverride ?? item.summary,
    primary: item.primary === true,
    accessRole: item.accessRole,
    defaultReminders: item.defaultReminders ?? [],
  }));
}

/** from〜to にかかる予定を、全カレンダーから集めて開始の早い順に返します。 */
export async function listEvents(from, to, calendars) {
  const targets = calendars?.length ? calendars : await listCalendars();
  const lists = await Promise.all(targets.map(async (calendar) => {
    const events = await listAll(eventsUrl(calendar.id), {
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: 'true', // 繰り返し予定を1回ずつに分けて受け取ります。
      maxResults: '2500',
      timeZone: 'Asia/Tokyo',
    }).catch((error) => {
      // 購読元が無くなったカレンダーだけを飛ばします。ほかの失敗は見落としになるため隠しません。
      if (error.status === 404) return [];
      throw error;
    });
    return events
      .filter((event) => event.status !== 'cancelled')
      .map((event) => ({
        ...event,
        calendarId: calendar.id,
        calendarName: calendar.name,
        accessRole: calendar.accessRole,
      }));
  }));
  return lists.flat().sort((a, b) => toRange(a).start - toRange(b).start);
}

/** To Doと結び付いた予定を探します。画面に出ている期間の外にある予定も見つかります。 */
export const findEventsByTodo = (calendarId, todoId) => findByProperty(calendarId, `${TODO_KEY}=${todoId}`);

/** from より後の、To Doと結び付いた予定をすべて探します。 */
export const listLinkedEvents = (calendarId, from) =>
  findByProperty(calendarId, `${LINKED_KEY}=1`, { timeMin: from.toISOString(), maxResults: '2500' });

/** from より後の、説明欄にTo Doの印が書かれた予定を探します。 */
export const findNotedEvents = (calendarId, from) =>
  search(calendarId, { q: TODO_KEY, timeMin: from.toISOString(), maxResults: '2500' });

const findByProperty = (calendarId, property, params) => search(calendarId, { privateExtendedProperty: property, ...params });

async function search(calendarId, params) {
  const events = await listAll(eventsUrl(calendarId), params);
  return events
    .filter((event) => event.status !== 'cancelled')
    .map((event) => ({ ...event, calendarId }));
}

export function createEvent(calendarId, body) {
  return googleJson(writeUrl(calendarId), { method: 'POST', body });
}

/** 1つの予定を変更します。繰り返し予定の1回分の id を渡すと、その回だけが変わります。 */
export function updateEvent(calendarId, eventId, patch) {
  const body = patch.start ? { ...patch, start: clearOtherForm(patch.start), end: clearOtherForm(patch.end) } : patch;
  return googleJson(writeUrl(calendarId, eventId), { method: 'PATCH', body });
}

/** 1つの予定を削除します。繰り返し予定の1回分の id を渡すと、その回だけが消えます。 */
export const deleteEvent = (calendarId, eventId) => googleJson(writeUrl(calendarId, eventId), { method: 'DELETE' });

const getEvent = (calendarId, eventId) => googleJson(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}`);

/** 繰り返しの元になっている予定を読みます。繰り返しの決まりは、この予定だけが持っています。 */
export const getMaster = (event) => getEvent(event.calendarId, event.recurringEventId);

/** 選んだ回と、繰り返しの元の予定、その前後の各回（個別に消した回も含む）をまとめて読みます。 */
export async function loadSeries(calendarId, eventId) {
  const instance = await getEvent(calendarId, eventId);
  const master = await getEvent(calendarId, instance.recurringEventId);
  const slot = slotOf(instance);
  const isEndless = !/UNTIL|COUNT/.test(master.recurrence?.join());
  const instances = await listAll(`${eventsUrl(calendarId)}/${encodeURIComponent(master.id)}/instances`, {
    showDeleted: 'true',
    maxResults: '2500',
    // 前の日へ移した回も見つかるよう、少し前から読みます。終わりの無い繰り返しは2年先までにします。
    timeMin: jstDate(addDays(slot, -60)).toISOString(),
    ...(isEndless && { timeMax: jstDate(addDays(slot, 731)).toISOString() }),
  });
  return { master, instance, instances };
}

/** 選んだ回から後をまとめて変更します。series は loadSeries の結果です。 */
export async function updateFuture(calendarId, series, patch, repeat) {
  const { master, instance } = series;
  const isTextOnly = !patch.start && repeat === undefined;
  // 最初の回の名前や場所だけなら、分ける必要がないので元の予定をそのまま直します。
  if (isTextOnly && isFirst(series) && !differsFromSeries(instance, master)) {
    await updateEvent(calendarId, master.id, patch);
    return;
  }
  const { past, next } = splitSeries({ ...series, patch, repeat });
  // 途中で失敗しても予定が無くならないよう、必ず新しい予定を作ってから元の予定を区切ります。
  // idを先に決めておくと、作成の返事だけが途切れたときも、作られた予定を消せます。
  const id = crypto.randomUUID().replaceAll('-', '');
  try {
    await createEvent(calendarId, { id, ...next });
  } catch (error) {
    await deleteEvent(calendarId, id).catch(() => {});
    throw error;
  }
  try {
    if (past) await updateEvent(calendarId, master.id, { recurrence: past });
    else await deleteEvent(calendarId, master.id);
  } catch (error) {
    if (await isCut(calendarId, master.id, past)) return;
    await deleteEvent(calendarId, id).catch(() => {
      throw new Error('途中で通信が切れたため、同じ予定が二重になっているかもしれません。カレンダーを確かめてください');
    });
    throw error;
  }
}

/** 返事だけが途切れて、実は元の予定を区切れていたかどうかを確かめます。 */
async function isCut(calendarId, masterId, past) {
  let master;
  try {
    master = await getEvent(calendarId, masterId);
  } catch (error) {
    if (error.status === 404 || error.status === 410) return !past;
    throw new Error('途中で通信が切れたため、同じ予定が二重になっているかもしれません。カレンダーを確かめてください');
  }
  if (master.status === 'cancelled') return !past;
  const ruleOf = (lines) => lines?.find((line) => line.startsWith('RRULE:'))?.split(/[:;]/).sort().join();
  return Boolean(past) && ruleOf(master.recurrence) === ruleOf(past);
}

/** 選んだ回から後をまとめて削除します。過去の回は残ります。 */
export async function deleteFuture(calendarId, eventId) {
  const instance = await getEvent(calendarId, eventId);
  const master = await getEvent(calendarId, instance.recurringEventId);
  if (isFirst({ master, instance })) await deleteEvent(calendarId, master.id);
  else await updateEvent(calendarId, master.id, { recurrence: endBefore({ master, instance }) });
}

/** 終日⇔時刻つきを切り替えたとき、以前の形式の値が残らないように明示的に消します。 */
function clearOtherForm(time) {
  return time.date ? { date: time.date, dateTime: null, timeZone: null } : { ...time, date: null };
}
