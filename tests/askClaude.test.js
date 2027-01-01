import { test, expect } from 'vitest';
import { PRESETS, buildRequest } from '../app/src/logic/claudeRequest.js';
import { HEADER } from '../app/src/logic/todoRows.js';
import { TODO_KEY } from '../app/src/logic/todoEvents.js';

test('頼みごとの後ろに、データの場所と書き方の決まりが付く', () => {
  const text = buildRequest('  来週ジムを入れて  ');
  expect(text.startsWith('来週ジムを入れて\n')).toBe(true);
  for (const word of ['Googleカレンダー', 'Calendar scheduler ToDo', 'Calendar scheduler メモ', HEADER.join(', '), `${TODO_KEY}:`, 'OK']) {
    expect(text).toContain(word);
  }
});
test('何も書かなくても決まりだけは渡せる', () => {
  expect(buildRequest('').startsWith('【')).toBe(true);
});
test('選べる頼みごとには名前と文章がある', () => {
  expect(PRESETS.length).toBeGreaterThan(3);
  for (const { label, text } of PRESETS) expect(label && text).toBeTruthy();
});
