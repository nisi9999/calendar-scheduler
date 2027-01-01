import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';

const ME = 'me@example.com';
const event = (id, ymd) => ({ id, start: { dateTime: `${ymd}T10:00:00+09:00` }, end: { dateTime: `${ymd}T11:00:00+09:00` } });
const march = { from: '2027-03-01', days: 7 };
const april = { from: '2027-04-01', days: 7 };
let store;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: new Date('2027-01-06T12:00:00+09:00'), toFake: ['Date'] });
  stubStorage().set('cs.session', 'abc');
  store = await import('../app/src/data.js');
  store.data.calendars = [{ id: ME, name: ME, primary: true, accessRole: 'owner' }];
  Object.assign(store.data, { events: [event('soon', '2027-01-07')], loadedAt: Date.now() });
});
afterEach(() => vi.useRealTimers());
const token = ['/token', () => json({ access_token: 't', expires_in: 3600 })];
const items = (pattern, ...list) => [pattern, () => json({ items: list })];
const eventCalls = (calls) => calls.filter((c) => c.url.includes('/events'));

test('今日から2週間に収まる期間は、読み込み済みの予定を使う', async () => {
  const calls = stubFetch([]);
  expect(store.eventsIn({ from: '2027-01-06', days: 7 }).map((e) => e.id)).toEqual(['soon']);
  await store.loadRange({ from: '2027-01-06', days: 7 });
  expect(calls).toEqual([]);
});
test('昨日読んだ内容では足りない期間は、読み込み済みとみなさない', () => {
  store.data.loadedAt -= 24 * 60 * 60 * 1000;
  expect(store.eventsIn({ from: '2027-01-13', days: 7 })).toBeNull();
});
test('それ以外の期間は読み込むまで null、読んだ後は覚えておく', async () => {
  const calls = stubFetch([token, items('timeMin=2027-02-28', event('far', '2027-03-02'))]);
  expect(store.eventsIn(march)).toBeNull();
  await Promise.all([store.loadRange(march), store.loadRange(march)]);
  expect(store.eventsIn(march).map((e) => e.id)).toEqual(['far']);
  await store.loadRange(march);
  expect(eventCalls(calls)).toHaveLength(1);
});
test('読み込みに失敗した期間は null のままで、もう一度読める', async () => {
  stubFetch([token, ['/events', () => json({}, 500)]]);
  await expect(store.loadRange(march)).rejects.toThrow();
  expect(store.eventsIn(march)).toBeNull();
  stubFetch([token, items('/events', event('far', '2027-03-02'))]);
  await store.loadRange(march);
  expect(store.eventsIn(march)).toHaveLength(1);
});
test('読み込み直すと、古い期間を忘れて今見ている期間だけを読む', async () => {
  const calls = stubFetch([token, items('/events')]);
  await store.loadRange(march);
  await store.loadRange(april);
  await store.reloadRange(april);
  expect(store.eventsIn(march)).toBeNull();
  expect(store.eventsIn(april)).toEqual([]);
  expect(eventCalls(calls)).toHaveLength(3);
});
test('読み込み直しの前に始まった古い応答で、新しい内容を上書きしない', async () => {
  const answers = [];
  stubFetch([token, ['/events', () => new Promise((resolve) => { answers.push(resolve); })]]);
  const old = store.loadRange(march);
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  const fresh = store.reloadRange(march);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1](json({ items: [event('new', '2027-03-02')] }));
  await fresh;
  answers[0](json({ items: [event('old', '2027-03-02')] }));
  await old;
  expect(store.eventsIn(march).map((e) => e.id)).toEqual(['new']);
});
test('To Doと結び付いた予定を、期間に関係なくまとめて読む', async () => {
  const calls = stubFetch([token, items('privateExtendedProperty=csLinked=1', event('linked', '2027-05-01'))]);
  await store.loadLinked();
  expect(store.data.linked.map((e) => e.id)).toEqual(['linked']);
  expect(eventCalls(calls)[0].url).toContain('timeMin=2026-12-06T15:00:00.000Z');
});
test('ログアウトすると、期間ごとの予定も消える', async () => {
  stubFetch([token, items('/events', event('far', '2027-03-02'))]);
  await store.loadRange(march);
  store.clearData();
  expect(store.eventsIn(march)).toBeNull();
});
