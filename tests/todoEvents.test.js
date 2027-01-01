import { test, expect } from 'vitest';
import { linkTo, linkedTodoId, eventsByTodo, markDone, notedTodoId } from '../app/src/logic/todoEvents.js';
import { choosePane, validPanes } from '../app/src/logic/panes.js';

test('予定に付けたTo Doのidを読み取れる。無ければ undefined', () => {
  expect(linkedTodoId(linkTo('t1'))).toBe('t1');
  expect(linkedTodoId({})).toBeUndefined();
});
test('To Doごとに、いちばん早い予定を引ける', () => {
  const event = (id, todoId, hour) => ({ id, ...linkTo(todoId), start: { dateTime: `2027-01-05T${hour}:00:00+09:00` }, end: { dateTime: `2027-01-05T${hour}:30:00+09:00` } });
  const map = eventsByTodo([event('late', 't1', 15), event('early', 't1', 10), event('other', 't2', 12), { id: 'plain', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }]);
  expect([...map].map(([todoId, e]) => [todoId, e.id])).toEqual([['t1', 'early'], ['t2', 'other']]);
  expect(eventsByTodo(null).size).toBe(0);
});
test.each([['洗車', true, '【完了】洗車'], ['【完了】洗車', true, '【完了】洗車'], ['【完了】洗車', false, '洗車'], ['洗車', false, '洗車'], [undefined, true, '【完了】']])('%s を完了=%s にすると %s', (name, done, expected) => {
  expect(markDone(name, done)).toBe(expected);
});
test('片側だけを切り替える', () => {
  expect(choosePane({ left: 'events', right: 'todo' }, 'left', 'free')).toEqual({ left: 'free', right: 'todo' });
});
test('反対側に出ているものを選ぶと、左右が入れ替わる', () => {
  expect(choosePane({ left: 'events', right: 'todo' }, 'left', 'todo')).toEqual({ left: 'todo', right: 'events' });
  expect(choosePane({ left: 'events', right: 'todo' }, 'right', 'events')).toEqual({ left: 'todo', right: 'events' });
});
test('右に出せないものが押し出されたら、右には別のものを出す', () => {
  expect(choosePane({ left: 'settings', right: 'todo' }, 'left', 'todo')).toEqual({ left: 'todo', right: 'events' });
  expect(choosePane({ left: 'free', right: 'events' }, 'left', 'events')).toEqual({ left: 'events', right: 'todo' });
});
test.each([[null], ['x'], [{ left: 'todo', right: 'todo' }], [{ left: 'events', right: 'settings' }]])('保存された並びがおかしければ初期値に戻す: %j', (saved) => {
  expect(validPanes(saved)).toEqual({ left: 'events', right: 'todo' });
});

test('Claudeが説明欄に書いた印から、To Doのidを読み取る', () => {
  const noted = (description, rest) => notedTodoId({ description, ...rest });
  expect(noted('持ち物\ncsTodoId:ab-12')).toBe('ab-12');
  expect(noted('メモ<br>csTodoId: ab-12<br>')).toBe('ab-12');
  expect(noted('csTodoId：ab-12')).toBe('ab-12');
  expect(noted('ふつうのメモ')).toBeUndefined();
  expect(notedTodoId({})).toBeUndefined();
});
