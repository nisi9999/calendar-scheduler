// 画面に出すデータの置き場所です。
// 最後に読んだ内容を端末にも残し、次に開いたときや圏外のときにすぐ表示できるようにします。
import { listCalendars, listEvents } from './google/calendar.js';
import { readTodos } from './google/sheets.js';
import { jstDate, toYmd, addDays } from './logic/time.js';

const CACHE_KEY = 'cs.cache';
export const AGENDA_DAYS = 14;

const empty = { calendars: [], events: null, todos: null, loadedAt: null };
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
}

/** 今日から2週間の予定を読み込みます。 */
export async function loadEvents() {
  const calendars = await listCalendars();
  const today = toYmd(new Date());
  const events = await listEvents(jstDate(today), jstDate(addDays(today, AGENDA_DAYS)), calendars);
  Object.assign(data, { calendars, events, loadedAt: Date.now() });
  saveCache();
}

export async function loadTodos() {
  data.todos = await readTodos();
  saveCache();
}

/** メインのカレンダーのidは、本人のメールアドレスと同じです。 */
export const selfEmail = () => data.calendars.find((calendar) => calendar.primary)?.id;

/** 予定を書き込めるカレンダー（メインと「仕事」）です。メインを先頭にします。 */
export const writableCalendars = () =>
  data.calendars
    .filter(({ primary, name, accessRole }) => (primary || name === '仕事') && ['owner', 'writer'].includes(accessRole))
    .sort((a, b) => Number(b.primary) - Number(a.primary));
