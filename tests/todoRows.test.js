import { test, expect } from 'vitest';
import { HEADER, rowToTodo, todoToRow, sortTodos, newTodo } from '../app/src/logic/todoRows.js';

const row = (over = {}) => HEADER.map((key) => ({ id: 'x1', title: '牛乳', done: 'FALSE', ...over })[key] ?? '');

test('列の順番は決めた形式どおり', () => {
  expect(HEADER).toEqual(['id', 'title', 'done', 'due', 'memo', 'created_at', 'done_at', 'group']);
});
test.each([['TRUE', true], ['true', true], [' TRUE ', true], ['FALSE', false], ['', false]])('done が "%s" なら %s', (text, expected) => {
  expect(rowToTodo(row({ done: text }), 2).done).toBe(expected);
});
test('右側の空セルが省略された短い行も読める', () => {
  expect(rowToTodo(['x1', '牛乳'], 3)).toEqual({
    id: 'x1', title: '牛乳', done: false, due: null, memo: '', createdAt: '', doneAt: null, group: '', rowNumber: 3,
  });
});
test('idが空なら仮のidを付けて needsId の印をつける', () => {
  expect(rowToTodo(row({ id: '' }), 5)).toMatchObject({ id: 'row-5', needsId: true });
});
test('titleが空の行（余分な空行）は null', () => {
  expect(rowToTodo([], 4)).toBeNull();
  expect(rowToTodo(row({ title: '  ' }), 4)).toBeNull();
});
test('スラッシュ区切りの期限もハイフン区切りにそろえる', () => {
  expect(rowToTodo(row({ due: '2027/1/5' }), 2).due).toBe('2027-01-05');
});
test('行→データ→行で元に戻る', () => {
  const r = ['x1', '牛乳', 'TRUE', '2027-01-05', '低脂肪', '2027-01-01T00:00:00.000Z', '2027-01-02T00:00:00.000Z', '仕事'];
  expect(todoToRow(rowToTodo(r, 2))).toEqual(r);
  const minimal = ['x1', '牛乳', 'FALSE', '', '', '', '', ''];
  expect(todoToRow(rowToTodo(minimal, 2))).toEqual(minimal);
});
test('未完了が先（期限順→期限なしは作成順）、完了は新しい順', () => {
  const t = (id, over) => ({ id, done: false, due: null, createdAt: '', doneAt: null, ...over });
  const todos = [
    t('done-old', { done: true, doneAt: '2027-01-01' }),
    t('none-late', { createdAt: '2027-01-02' }),
    t('done-new', { done: true, doneAt: '2027-01-03' }),
    t('due-late', { due: '2027-02-01' }),
    t('none-early', { createdAt: '2027-01-01' }),
    t('due-soon', { due: '2027-01-05' }),
  ];
  expect(sortTodos(todos).map((x) => x.id)).toEqual(['due-soon', 'due-late', 'none-early', 'none-late', 'done-new', 'done-old']);
  expect(todos[0].id).toBe('done-old'); // 元の配列は並べ替えない
});
test('新しいTo Doは未完了で、ランダムなidと作成時刻を持つ', () => {
  const todo = newTodo('洗車', { due: '2027-01-08' }, new Date('2027-01-01T00:00:00Z'));
  expect(todo).toMatchObject({ title: '洗車', done: false, due: '2027-01-08', memo: '', createdAt: '2027-01-01T00:00:00.000Z', doneAt: null });
  expect(todo.id).toMatch(/^[0-9a-f-]{36}$/);
});
