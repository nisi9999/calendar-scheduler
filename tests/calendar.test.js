import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';

let cal;
beforeEach(async () => {
  vi.resetModules();
  stubStorage().set('cs.session', 'abc');
  cal = await import('../app/src/google/calendar.js');
});
const token = ['/token', () => json({ access_token: 't', expires_in: 3600 })];
const list = ['calendarList', () => json({ items: [
  { id: 'me@example.com', summary: 'me@example.com', primary: true, accessRole: 'owner' },
  { id: 'work', summary: '仕事', accessRole: 'owner' },
  { id: 'holiday', summary: 'Holidays', summaryOverride: '祝日', accessRole: 'reader' },
] })];
const at = (id, dateTime) => ({ id, start: { dateTime }, end: { dateTime } });
const from = new Date('2027-01-01T00:00:00+09:00');
const to = new Date('2027-01-15T00:00:00+09:00');

test('全カレンダーの予定を時刻順にまとめ、カレンダーの情報を付ける', async () => {
  const calls = stubFetch([token, list,
    ['calendars/me@example.com/events', () => json({ items: [at('b', '2027-01-05T10:00:00+09:00')] })],
    ['calendars/work/events', () => json({ items: [at('a', '2027-01-04T10:00:00+09:00'), { id: 'x', status: 'cancelled' }] })],
    ['calendars/holiday/events', () => json({ items: [{ id: 'h', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }] })],
  ]);
  const events = await cal.listEvents(from, to);
  expect(events.map((e) => [e.id, e.calendarId, e.calendarName, e.accessRole])).toEqual([
    ['a', 'work', '仕事', 'owner'], ['h', 'holiday', '祝日', 'reader'], ['b', 'me@example.com', 'me@example.com', 'owner'],
  ]);
  const url = calls.find((c) => c.url.includes('work/events')).url;
  expect(url).toContain('singleEvents=true');
  expect(url).toContain('timeMin=2026-12-31T15:00:00.000Z');
});
test('続きのページがあれば最後まで読む', async () => {
  stubFetch([token, ['calendarList', () => json({ items: [{ id: 'work', summary: '仕事', accessRole: 'owner' }] })],
    ['pageToken=p2', () => json({ items: [at('b', '2027-01-05T10:00:00+09:00')] })],
    ['work/events', () => json({ items: [at('a', '2027-01-04T10:00:00+09:00')], nextPageToken: 'p2' })]]);
  expect((await cal.listEvents(from, to)).map((e) => e.id)).toEqual(['a', 'b']);
});
test('作成・変更・削除のどれも通知を送らない', async () => {
  const calls = stubFetch([token, ['calendars/work/events', (c) => (c.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ id: 'n' }))]]);
  await cal.createEvent('work', { summary: 'ジム' });
  await cal.updateEvent('work', 'n', { summary: '泳ぐ' }, 'this');
  await cal.deleteEvent('work', 'n', 'this');
  const writes = calls.filter((c) => c.url.includes('calendars/'));
  expect(writes.map((c) => c.method)).toEqual(['POST', 'PATCH', 'DELETE']);
  expect(writes.every((c) => c.url.includes('sendUpdates=none'))).toBe(true);
});
test('時刻つき⇔終日を切り替えるとき、前の形式を消す指定を付ける', async () => {
  const calls = stubFetch([token, ['work/events', () => json({})]]);
  await cal.updateEvent('work', 'n', { start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }, 'this');
  expect(calls.at(-1).body.start).toEqual({ date: '2027-01-05', dateTime: null, timeZone: null });
});

const series = (master, instance) => stubFetch([token,
  [/GET .*work\/events\/m_1/, () => json({ id: 'm_1', recurringEventId: 'm', ...instance })],
  [/GET .*work\/events\/m\b/, () => json({ id: 'm', ...master })],
  [/(PATCH|DELETE) .*work\/events\/m\?/, (c) => (c.method === 'DELETE' ? new Response(null, { status: 204 }) : json({}))],
]);
const timed = (s, e) => ({ start: { dateTime: `${s}:00+09:00` }, end: { dateTime: `${e}:00+09:00` } });

test('「すべて」の時刻変更は、シリーズの開始日を変えずに時刻と長さだけ変える', async () => {
  const calls = series(timed('2027-01-05T10:00', '2027-01-05T11:00'), timed('2027-01-19T10:00', '2027-01-19T11:00'));
  await cal.updateEvent('work', 'm_1', { summary: 'x', ...timed('2027-01-19T18:30', '2027-01-19T20:00') }, 'all');
  const { body } = calls.at(-1);
  expect(body.summary).toBe('x');
  expect(new Date(body.start.dateTime).toISOString()).toBe('2027-01-05T09:30:00.000Z');
  expect(new Date(body.end.dateTime).toISOString()).toBe('2027-01-05T11:00:00.000Z');
  expect(body.start.timeZone).toBe('Asia/Tokyo');
});
test('「すべて」で終日予定の中身を変えても開始日は動かない', async () => {
  const calls = series({ start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }, { start: { date: '2027-01-12' }, end: { date: '2027-01-13' } });
  await cal.updateEvent('work', 'm_1', { start: { date: '2027-01-12' }, end: { date: '2027-01-14' } }, 'all');
  expect(calls.at(-1).body).toMatchObject({ start: { date: '2027-01-05' }, end: { date: '2027-01-07' } });
});
test('「すべて」で日付や終日を変えようとしたら、送らずに理由を伝える', async () => {
  const calls = series(timed('2027-01-05T10:00', '2027-01-05T11:00'), timed('2027-01-19T10:00', '2027-01-19T11:00'));
  await expect(cal.updateEvent('work', 'm_1', timed('2027-01-20T10:00', '2027-01-20T11:00'), 'all')).rejects.toThrow('この回だけ');
  await expect(cal.updateEvent('work', 'm_1', { start: { date: '2027-01-19' }, end: { date: '2027-01-20' } }, 'all')).rejects.toThrow('この回だけ');
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});
test('「すべて」の削除は繰り返しの元の予定を消す', async () => {
  const calls = series({}, {});
  await cal.deleteEvent('work', 'm_1', 'all');
  expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: expect.stringContaining('/events/m?') });
});
test('カレンダー一覧がまだ空なら、読み直してから予定を探す（重なりの見落としを防ぐ）', async () => {
  stubFetch([token, ['calendarList', () => json({ items: [{ id: 'work', summary: '仕事', accessRole: 'owner' }] })],
    ['work/events', () => json({ items: [at('a', '2027-01-04T10:00:00+09:00')] })]]);
  expect((await cal.listEvents(from, to, [])).map((e) => e.id)).toEqual(['a']);
});
test('無くなったカレンダー（404）は飛ばし、ほかの予定は表示する', async () => {
  stubFetch([token, list,
    ['holiday/events', () => json({}, 404)],
    ['work/events', () => json({ items: [at('a', '2027-01-04T10:00:00+09:00')] })],
    ['me@example.com/events', () => json({ items: [] })]]);
  expect((await cal.listEvents(from, to)).map((e) => e.id)).toEqual(['a']);
});
test('404以外の失敗は、予定が足りないまま表示せずにエラーにする', async () => {
  stubFetch([token, list, ['work/events', () => json({}, 500)], ['/events', () => json({ items: [] })]]);
  await expect(cal.listEvents(from, to)).rejects.toMatchObject({ status: 500 });
});
