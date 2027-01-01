import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';

const ME = 'me@example.com';
const todo = { id: 't1', title: '洗車' };
const start = new Date('2027-01-05T11:00:00+09:00');
const linked = (over = {}) => ({
  id: 'e1', summary: '洗車', organizer: { self: true }, creator: { email: ME },
  start: { dateTime: '2027-01-04T10:00:00+09:00' }, end: { dateTime: '2027-01-04T12:00:00+09:00' },
  extendedProperties: { private: { csTodoId: 't1' } }, ...over,
});
const yes = async () => true;
let scheduling;
beforeEach(async () => {
  vi.resetModules();
  stubStorage().set('cs.session', 'abc');
  const { data } = await import('../app/src/data.js');
  data.calendars = [{ id: ME, name: ME, primary: true, accessRole: 'owner' }];
  scheduling = await import('../app/src/scheduling.js');
});
const setup = (items) => stubFetch([
  ['/token', () => json({ access_token: 't', expires_in: 3600 })],
  [/GET .*privateExtendedProperty=csTodoId=t1/, () => json({ items })],
  [/(POST|PATCH) /, () => json({})],
]);
const writes = (calls) => calls.filter((c) => c.method !== 'GET' && !c.url.endsWith('/token'));

test('初めてのTo Doは、1時間の予定をメインに作ってidで結ぶ', async () => {
  const calls = setup([]);
  expect(await scheduling.scheduleTodo(todo, start, yes)).toBe(true);
  expect(writes(calls)).toHaveLength(1);
  expect(writes(calls)[0]).toMatchObject({ method: 'POST', url: expect.stringContaining(`calendars/${ME}/events?sendUpdates=none`), body: {
    summary: '洗車', start: { dateTime: '2027-01-05T11:00:00+09:00' }, end: { dateTime: '2027-01-05T12:00:00+09:00' },
    extendedProperties: { private: { csTodoId: 't1', csLinked: '1' } },
  } });
});
test('既に予定になっていれば増やさず、長さを保って移す', async () => {
  const calls = setup([linked()]);
  await scheduling.scheduleTodo(todo, start, yes);
  expect(writes(calls)).toHaveLength(1);
  expect(writes(calls)[0]).toMatchObject({ method: 'PATCH', url: expect.stringContaining('events/e1?'), body: { start: { dateTime: '2027-01-05T11:00:00+09:00' }, end: { dateTime: '2027-01-05T13:00:00+09:00' } } });
});
test('終日に変えられていた予定は、1時間の予定として移す', async () => {
  const calls = setup([linked({ start: { date: '2027-01-04' }, end: { date: '2027-01-05' } })]);
  await scheduling.scheduleTodo(todo, start, yes);
  expect(writes(calls)[0].body.end).toMatchObject({ dateTime: '2027-01-05T12:00:00+09:00', date: null });
});
test('重なりの確認でやめたら、何も書かない', async () => {
  const calls = setup([]);
  expect(await scheduling.scheduleTodo(todo, start, async () => false)).toBe(false);
  expect(writes(calls)).toEqual([]);
});
test('ほかの参加者がいる予定は移さず、理由を知らせる', async () => {
  const calls = setup([linked({ attendees: [{ email: 'friend@example.com' }] })]);
  await expect(scheduling.scheduleTodo(todo, start, yes)).rejects.toThrow('変更できません');
  expect(writes(calls)).toEqual([]);
});
test('完了にすると【完了】を付け、戻すと外す', async () => {
  let calls = setup([linked()]);
  expect(await scheduling.syncDone(todo, true)).toBe(true);
  expect(writes(calls)[0].body).toEqual({ summary: '【完了】洗車' });
  calls = setup([linked({ summary: '【完了】洗車' })]);
  await scheduling.syncDone(todo, false);
  expect(writes(calls)[0].body).toEqual({ summary: '洗車' });
});
test('予定が無い・変更できない・既に付いているときは書かない', async () => {
  for (const items of [[], [linked({ attendees: [{ email: 'friend@example.com' }] })], [linked({ summary: '【完了】洗車' })]]) {
    const calls = setup(items);
    expect(await scheduling.syncDone(todo, true)).toBe(false);
    expect(writes(calls)).toEqual([]);
  }
});
