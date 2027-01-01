// Googleカレンダーの読み書きです。
import { CALENDAR_API } from '../config.js';
import { googleJson } from './api.js';
import { TODO_KEY, LINKED_KEY } from '../logic/todoEvents.js';
import { toRange, toYmd, toHm, jstDate, addDays } from '../logic/time.js';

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

/** scope が 'all' のときは、繰り返しのすべての回を変更します。 */
export async function updateEvent(calendarId, eventId, patch, scope = 'this') {
  let targetId = eventId;
  let body = patch;
  if (scope === 'all') {
    const instance = await getEvent(calendarId, eventId);
    targetId = instance.recurringEventId ?? eventId;
    if (patch.start) {
      const master = await getEvent(calendarId, targetId);
      body = { ...patch, ...timesForSeries(master, instance, patch) };
    }
  }
  if (body.start) body = { ...body, start: clearOtherForm(body.start), end: clearOtherForm(body.end) };
  return googleJson(writeUrl(calendarId, targetId), { method: 'PATCH', body });
}

export async function deleteEvent(calendarId, eventId, scope = 'this') {
  const targetId = scope === 'all'
    ? (await getEvent(calendarId, eventId)).recurringEventId ?? eventId
    : eventId;
  await googleJson(writeUrl(calendarId, targetId), { method: 'DELETE' });
}

const getEvent = (calendarId, eventId) => googleJson(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}`);

/**
 * 「すべて」を変更するときの開始・終了を計算します。
 * 画面に出ているのは途中の1回分なので、その日付をそのまま送ると
 * それより前の回が消えてしまいます。シリーズの最初の日付は保ち、時刻と長さだけを反映します。
 */
function timesForSeries(master, instance, patch) {
  const before = toRange(instance);
  const after = toRange(patch);
  const typeChanged = Boolean(patch.start.date) !== Boolean(master.start.date);
  if (typeChanged || toYmd(before.start) !== toYmd(after.start)) {
    throw new Error('日付や「終日」の変更は、すべての回にはまとめて反映できません。「この回だけ」を選んでください');
  }
  const firstDay = toYmd(toRange(master).start);
  const length = after.end - after.start;
  if (patch.start.date) {
    return { start: { date: firstDay }, end: { date: addDays(firstDay, Math.round(length / 86400000)) } };
  }
  const start = jstDate(firstDay, toHm(after.start));
  return { start: toTimed(start), end: toTimed(new Date(start.getTime() + length)) };
}

const toTimed = (date) => ({ dateTime: date.toISOString(), timeZone: 'Asia/Tokyo' });

/** 終日⇔時刻つきを切り替えたとき、以前の形式の値が残らないように明示的に消します。 */
function clearOtherForm(time) {
  return time.date ? { date: time.date, dateTime: null, timeZone: null } : { ...time, date: null };
}
