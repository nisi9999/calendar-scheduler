import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';

const ME = 'me@example.com';
const event = (id, over = {}) => ({
  id, summary: '洗車', organizer: { self: true }, creator: { email: ME },
  start: { dateTime: '2027-01-04T10:00:00+09:00' }, end: { dateTime: '2027-01-04T12:00:00+09:00' }, ...over,
});
const link = (id) => ({ extendedProperties: { private: { csTodoId: id, csLinked: '1' } } });
const note = (id) => ({ description: `csTodoId:${id}` });
let data;
let reconcile;
beforeEach(async () => {
  vi.resetModules();
  stubStorage().set('cs.session', 'abc');
  ({ data } = await import('../app/src/data.js'));
  data.calendars = [{ id: ME, name: ME, primary: true, accessRole: 'owner' }];
  ({ reconcile } = await import('../app/src/scheduling.js'));
});
/** linked は既に結び付いた予定、noted は説明欄に印がある予定です。 */
const setup = (todos, { linked = [], noted = [] }) => {
  data.todos = todos;
  return stubFetch([
    ['/token', () => json({ access_token: 't', expires_in: 3600 })],
    [/GET .*csLinked=1/, () => json({ items: linked })],
    [/GET .*q=csTodoId/, () => json({ items: noted })],
    [/GET .*privateExtendedProperty=csTodoId=/, () => json({ items: linked })],
    [/PATCH /, () => json({})],
  ]);
};
const writes = (calls) => calls.filter((c) => c.method === 'PATCH');

test('Claudeが予定にしたTo Doを結び付け、誰にも通知しない', async () => {
  const calls = setup([{ id: 't1', title: '洗車', done: false }], { noted: [event('e1', note('t1'))] });
  expect(await reconcile()).toBe(true);
  expect(writes(calls)).toHaveLength(1);
  expect(writes(calls)[0]).toMatchObject({ url: expect.stringContaining('/events/e1?sendUpdates=none'), body: link('t1') });
  expect(Object.keys(writes(calls)[0].body)).toEqual(['extendedProperties']);
});
test('シートで完了にされたTo Doの予定に【完了】を付ける', async () => {
  const calls = setup([{ id: 't1', title: '洗車', done: true }], { linked: [event('e1', link('t1'))] });
  expect(await reconcile()).toBe(true);
  expect(writes(calls).map((c) => c.body)).toEqual([{ summary: '【完了】洗車' }]);
});
test('未完了に戻されていたら外す', async () => {
  const calls = setup([{ id: 't1', title: '洗車', done: false }], { linked: [event('e1', { ...link('t1'), summary: '【完了】洗車' })] });
  await reconcile();
  expect(writes(calls).map((c) => c.body)).toEqual([{ summary: '洗車' }]);
});
test('そろっていれば何も書かない', async () => {
  const calls = setup([{ id: 't1', title: '洗車', done: false }], { linked: [event('e1', { ...link('t1'), ...note('t1') })], noted: [event('e1', { ...link('t1'), ...note('t1') })] });
  expect(await reconcile()).toBe(false);
  expect(writes(calls)).toEqual([]);
});
test('知らないid・消されたTo Do・変更できない予定には触れない', async () => {
  const guests = { attendees: [{ email: 'friend@example.com' }] };
  const calls = setup([{ id: 't1', title: '洗車', done: true }], {
    linked: [event('e1', { ...link('t1'), ...guests }), event('e2', link('gone'))],
    noted: [event('e3', note('unknown')), event('e4', { ...note('t1'), ...guests })],
  });
  expect(await reconcile()).toBe(false);
  expect(writes(calls)).toEqual([]);
});
test('To Doをまだ読めていなければ何もしない', async () => {
  const calls = setup(null, {});
  expect(await reconcile()).toBe(false);
  expect(calls).toEqual([]);
});
