import { test, expect } from 'vitest';
import { appendText, fitSize } from '../app/src/logic/photoText.js';

test.each([
  ['', '読んだ', '読んだ'],
  ['買い物', '読んだ', '買い物\n読んだ'],
  ['買い物\n', '読んだ', '買い物\n読んだ'],
  ['買い物', '  \n', '買い物'],
  ['買い物', '\n1行目\n2行目\n', '買い物\n1行目\n2行目'],
])('「%s」の最後に足す', (text, added, expected) => {
  expect(appendText(text, added)).toBe(expected);
});
test('長い方を2000に合わせて縮め、小さい写真は大きくしない', () => {
  expect(fitSize(4032, 3024)).toEqual({ width: 2000, height: 1500 });
  expect(fitSize(3024, 4032)).toEqual({ width: 1500, height: 2000 });
  expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
  expect(fitSize(10000, 2)).toEqual({ width: 2000, height: 1 });
});
