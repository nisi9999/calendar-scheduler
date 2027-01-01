import { test, expect } from 'vitest';
import { groupNames, groupSections, planGroupEdit, mergeGroups } from '../app/src/logic/todoGroups.js';
import { rowToTodo } from '../app/src/logic/todoRows.js';

const todo = (id, group, over) => ({ id, group, done: false, due: null, createdAt: '', doneAt: null, ...over });

test('分類は保存した順。シートにだけある分類は後ろに足す', () => {
  expect(groupNames(['仕事', '家'], [todo('a', '旅行'), todo('b', '家'), todo('c', '')])).toEqual(['仕事', '家', '旅行']);
});
test('空欄・重複・「未分類」は分類の名前として数えない', () => {
  expect(groupNames(['仕事', ' 仕事 ', '', '未分類'], [])).toEqual(['仕事']);
});
test('終わったTo Doにしか残っていない分類は出さない', () => {
  expect(groupNames([], [todo('a', '昔', { done: true })])).toEqual([]);
});
test('前の版で端末に残したデータ（分類なし）も読める', () => {
  const old = { id: 'a', done: false };
  expect(groupSections([old], groupNames(undefined, [old]))).toEqual([{ name: '', todos: [old] }]);
});
test('空の分類も残し、未分類は最後に置く', () => {
  const [a, b] = [todo('a', ''), todo('b', '仕事')];
  expect(groupSections([a, b], ['仕事', '家'])).toEqual([{ name: '仕事', todos: [b] }, { name: '家', todos: [] }, { name: '', todos: [a] }]);
});
test('シートに「未分類」と書いてあれば、分類なしとして読む', () => {
  expect(rowToTodo(['a', '牛乳', '', '', '', '', '', ' 未分類 '], 2).group).toBe('');
  expect(rowToTodo(['a', '牛乳', '', '', '', '', '', ' 仕事 '], 2).group).toBe('仕事');
});
test('名前の変更・削除・追加・並べ替えを1回の変更にまとめる', () => {
  const plan = planGroupEdit(['仕事', '家', '旅行'], [{ from: '家', name: '家' }, { from: null, name: ' 買い物 ' }, { from: '仕事', name: '会社' }]);
  expect(plan).toEqual({ names: ['家', '買い物', '会社'], renames: { 仕事: '会社', 旅行: '' } });
});
test('2つの名前を入れ替えても混ざらない', () => {
  expect(planGroupEdit(['A', 'B'], [{ from: 'A', name: 'B' }, { from: 'B', name: 'A' }]).renames).toEqual({ A: 'B', B: 'A' });
});
test.each([[['']], [['仕事', '仕事']], [['未分類']]])('使えない名前 %j は理由を伝える', (names) => {
  expect(() => planGroupEdit([], names.map((name) => ({ from: null, name })))).toThrow('分類');
});
test('編集中に別の端末で足された分類は消さない', () => {
  expect(mergeGroups(['仕事', '家', '新入り'], ['仕事', '家'], ['家'])).toEqual(['家', '新入り']);
});
