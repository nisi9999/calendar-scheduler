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
  await cal.updateEvent('work', 'n', { summary: '泳ぐ' });
  await cal.deleteEvent('work', 'n');
  const writes = calls.filter((c) => c.url.includes('calendars/'));
  expect(writes.map((c) => c.method)).toEqual(['POST', 'PATCH', 'DELETE']);
  expect(writes.every((c) => c.url.includes('sendUpdates=none'))).toBe(true);
});
test('時刻つき⇔終日を切り替えるとき、前の形式を消す指定を付ける', async () => {
  const calls = stubFetch([token, ['work/events', () => json({})]]);
  await cal.updateEvent('work', 'n', { start: { date: '2027-01-05' }, end: { date: '2027-01-06' } });
  expect(calls.at(-1).body.start).toEqual({ date: '2027-01-05', dateTime: null, timeZone: null });
});

const timed = (s, e) => ({ start: { dateTime: `${s}:00+09:00`, timeZone: 'Asia/Tokyo' }, end: { dateTime: `${e}:00+09:00`, timeZone: 'Asia/Tokyo' } });
const master = { id: 'm', summary: 'ジム', ...timed('2027-01-05T10:00', '2027-01-05T11:00'), recurrence: ['RRULE:FREQ=WEEKLY'] };
const nth = (ymd) => ({ id: `m_${ymd}`, recurringEventId: 'm', summary: 'ジム', originalStartTime: { dateTime: `${ymd}T10:00:00+09:00` }, ...timed(`${ymd}T10:00`, `${ymd}T11:00`) });
/** 繰り返し予定のあるGoogleの代わりです。patch で、過去を区切るときの応答を変えられます。 */
const google = ({ patch = () => json({}), create = (c) => json(c.body), current = () => master } = {}) => stubFetch([token,
  [/GET .*\/events\/m\/instances/, () => json({ items: [nth('2027-01-19'), nth('2027-01-26')] })],
  [/GET .*\/events\/m_/, (c) => json(nth(c.url.match(/m_([\d-]+)/)[1]))],
  [/GET .*\/events\/m$/, () => json(current())],
  [/PATCH /, patch],
  [/POST /, create],
  [/DELETE /, () => new Response(null, { status: 204 })],
]);
const writes = (calls) => calls.filter((c) => c.method !== 'GET' && c.url.includes('/calendars/'));
const later = timed('2027-01-19T18:30', '2027-01-19T20:00');

test('「今後」の変更は、新しい予定を作ってから過去を区切る', async () => {
  const calls = google();
  await cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-19'), later);
  const [create, patch] = writes(calls);
  expect([create.method, patch.method]).toEqual(['POST', 'PATCH']);
  expect(create.body).toMatchObject({ summary: 'ジム', ...later, recurrence: ['RRULE:FREQ=WEEKLY'] });
  expect(patch.url).toContain('/events/m?');
  expect(patch.body).toEqual({ recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270118T145959Z'] });
  expect(writes(calls).every((c) => c.url.includes('sendUpdates=none'))).toBe(true);
});
test('過去を区切れなかったら、作った予定を消して元に戻す', async () => {
  const calls = google({ patch: () => json({}, 500) });
  await expect(cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-19'), later)).rejects.toMatchObject({ status: 500 });
  const all = writes(calls);
  expect(all.at(-1)).toMatchObject({ method: 'DELETE', url: expect.stringContaining(`/events/${all[0].body.id}?`) });
});
test('返事だけが途切れて実は区切れていたら、新しい予定は消さない', async () => {
  let cut = false;
  const calls = google({ patch: () => { cut = true; throw new TypeError('通信'); }, current: () => (cut ? { ...master, recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270118T145959Z'] } : master) });
  await cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-19'), later);
  expect(writes(calls).some((c) => c.method === 'DELETE')).toBe(false);
});
test('新しい予定を作れなければ、元の予定には触らない', async () => {
  const calls = google({ create: () => json({}, 500) });
  await expect(cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-19'), later)).rejects.toMatchObject({ status: 500 });
  expect(writes(calls).some((c) => c.url.includes('/events/m?'))).toBe(false);
});
test('最初の回の名前だけを変えるときは、分けずに元の予定を直す', async () => {
  const calls = google();
  await cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-05'), { summary: '泳ぐ' });
  expect(writes(calls).map((c) => [c.method, c.body])).toEqual([['PATCH', { summary: '泳ぐ' }]]);
});
test('最初の回の時刻を変えるときは、作り直して元の予定を消す', async () => {
  const calls = google();
  await cal.updateFuture('work', await cal.loadSeries('work', 'm_2027-01-05'), timed('2027-01-05T18:00', '2027-01-05T19:00'));
  expect(writes(calls).map((c) => c.method)).toEqual(['POST', 'DELETE']);
});
test('「今後」の削除は過去を残し、最初の回からなら全部を消す', async () => {
  let calls = google();
  await cal.deleteFuture('work', 'm_2027-01-19');
  expect(writes(calls).map((c) => [c.method, c.body])).toEqual([['PATCH', { recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270118T145959Z'] }]]);
  calls = google();
  await cal.deleteFuture('work', 'm_2027-01-05');
  expect(writes(calls)).toMatchObject([{ method: 'DELETE', url: expect.stringContaining('/events/m?') }]);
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
