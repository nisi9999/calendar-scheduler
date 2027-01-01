import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';
import { HEADER } from '../app/src/logic/todoRows.js';

let sheets, storage;
beforeEach(async () => {
  vi.resetModules();
  storage = stubStorage();
  storage.set('cs.session', 'abc');
  sheets = await import('../app/src/google/sheets.js');
});
const token = ['/token', () => json({ access_token: 't', expires_in: 3600 })];
const meta = [/GET .*spreadsheets\/S\?fields/, () => json({ sheets: [{ properties: { sheetId: 7, title: 'ToDo' } }] })];
const row = (id, title, extra = {}) => HEADER.map((k) => ({ id, title, done: 'FALSE', ...extra })[k] ?? '');
const rows = (...list) => [/GET .*values\/ToDo/, () => json({ values: [HEADER, ...list] })];
const ok = [/(PUT|POST) /, () => json({})];
const writes = (calls) => calls.filter((c) => c.method !== 'GET' && !c.url.endsWith('/token'));

test('既にファイルがあれば作らず、idを覚える', async () => {
  const calls = stubFetch([token, ['drive/v3/files', () => json({ files: [{ id: 'S' }] })]]);
  expect(await sheets.ensureTodoSheet()).toBe('S');
  expect(await sheets.ensureTodoSheet()).toBe('S');
  expect(calls.filter((c) => c.url.includes('drive'))).toHaveLength(1);
  expect(calls.at(-1).url).toContain("name='Calendar scheduler ToDo'".replaceAll(' ', '+'));
  expect(writes(calls)).toEqual([]);
});
test('ファイルが無ければ、見出し行つきで1つだけ作る', async () => {
  const calls = stubFetch([token, ['drive/v3/files', () => json({ files: [] })], ['spreadsheets/S:batchUpdate', () => json({})], ['v4/spreadsheets', () => json({ spreadsheetId: 'S' })]]);
  expect(await Promise.all([sheets.ensureTodoSheet(), sheets.ensureTodoSheet()])).toEqual(['S', 'S']);
  const created = calls.filter((c) => c.url.endsWith('v4/spreadsheets'));
  expect(created).toHaveLength(1);
  expect(created[0].body.properties.title).toBe('Calendar scheduler ToDo');
  const [tab] = created[0].body.sheets;
  expect(tab.properties.title).toBe('ToDo');
  expect(tab.data[0].rowData[0].values.map((v) => v.userEnteredValue.stringValue)).toEqual(HEADER);
});

test('空行を飛ばして読み、idの無い行にはidを書き戻す', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, rows(row('a', '牛乳'), [], ['', '洗車', 'true']), ok]);
  const todos = await sheets.readTodos();
  expect(todos.map((t) => [t.title, t.rowNumber, t.done])).toEqual([['牛乳', 2, false], ['洗車', 4, true]]);
  expect(todos[1].id).toMatch(/^[0-9a-f-]{36}$/);
  expect(writes(calls)).toHaveLength(1);
  expect(writes(calls)[0].body).toEqual({ valueInputOption: 'RAW', data: [{ range: 'ToDo!A4', values: [[todos[1].id]] }] });
});
test('行のコピーでidが重複していたら、後ろの行に新しいidを付ける', async () => {
  storage.set('cs.sheetId', 'S');
  stubFetch([token, rows(row('a', '牛乳'), row('a', '卵')), ok]);
  const [first, second] = await sheets.readTodos();
  expect(first.id).toBe('a');
  expect(second.id).not.toBe('a');
});
test('覚えていたファイルが消えていたら、探し直す', async () => {
  storage.set('cs.sheetId', 'OLD');
  stubFetch([token, ['spreadsheets/OLD', () => json({}, 404)], ['drive/v3/files', () => json({ files: [{ id: 'S' }] })], rows(row('a', '牛乳'))]);
  expect(await sheets.readTodos()).toHaveLength(1);
  expect(storage.get('cs.sheetId')).toBe('S');
});
test('追加は最後の行の後ろに、文字列として書く', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, meta, ok]);
  await sheets.addTodo({ id: 'n', title: '=1+1', done: false, due: null, memo: '', createdAt: 'c', doneAt: null, group: '仕事' });
  const { appendCells } = writes(calls)[0].body.requests[0];
  expect(appendCells.sheetId).toBe(7);
  expect(appendCells.rows[0].values.map((v) => v.userEnteredValue.stringValue)).toEqual(['n', '=1+1', 'FALSE', '', '', 'c', '', '仕事']);
});
test('更新は、行がずれていたらidで探し直して書く', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, rows(row('new', '割り込み'), row('a', '牛乳')), ok]);
  const updated = await sheets.updateTodo({ id: 'a', title: '牛乳', rowNumber: 2 }, { done: true, doneAt: 'd' });
  expect(writes(calls)[0]).toMatchObject({ method: 'PUT', url: expect.stringContaining('ToDo!A3:H3'), body: { values: [row('a', '牛乳', { done: 'TRUE', done_at: 'd' })] } });
  expect(updated).toMatchObject({ rowNumber: 3, done: true });
});
test('更新は、Claudeが先に直した他の項目を消さない', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, rows(row('a', '牛乳', { memo: 'Claudeが追記' })), ok]);
  await sheets.updateTodo({ id: 'a', title: '牛乳', memo: '', rowNumber: 2 }, { done: true });
  expect(writes(calls)[0].body.values[0][4]).toBe('Claudeが追記');
});
test('更新・削除の相手が見つからなければ、何も書かずに知らせる', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, meta, rows(row('b', '別の行'))]);
  await expect(sheets.updateTodo({ id: 'a', rowNumber: 2 }, { done: true })).rejects.toThrow('見つかりません');
  await expect(sheets.deleteTodo({ id: 'a', rowNumber: 2 })).rejects.toThrow('見つかりません');
  expect(writes(calls)).toEqual([]);
});
test('削除は、idが一致する行だけを1行消す', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, meta, rows(row('x', '別'), row('a', '牛乳')), ok]);
  await sheets.deleteTodo({ id: 'a', rowNumber: 2 });
  expect(writes(calls)[0].body.requests).toEqual([{ deleteDimension: { range: { sheetId: 7, dimension: 'ROWS', startIndex: 2, endIndex: 3 } } }]);
});

const tabs = (...titles) => [/GET .*spreadsheets\/S\?fields/, () => json({ sheets: titles.map((title, i) => ({ properties: { sheetId: 7 + i, title } })) })];
const groupRows = (...names) => [/GET .*values\/(分類|%E5%88%86%E9%A1%9E)/, () => json({ values: names.map((name) => [name]) })];

test('分類の列がまだ無いシートには、見出しを足す（データは変えない）', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, [/GET .*values\/ToDo/, () => json({ values: [HEADER.slice(0, 7), ['a', '牛乳', 'FALSE']] })], ok]);
  expect((await sheets.readTodos())[0]).toMatchObject({ title: '牛乳', group: '' });
  expect(writes(calls)).toHaveLength(1);
  expect(writes(calls)[0].body.data).toEqual([{ range: 'ToDo!H1', values: [['group']] }]);
});
test('「分類」タブが無ければ、分類なしとして扱う', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, tabs('ToDo')]);
  expect(await sheets.readGroups()).toEqual([]);
  expect(writes(calls)).toEqual([]);
});
test('「分類」タブから、見出しを除いた名前を読む', async () => {
  storage.set('cs.sheetId', 'S');
  stubFetch([token, tabs('ToDo', '分類'), groupRows('name', '仕事', '家')]);
  expect(await sheets.readGroups()).toEqual(['仕事', '家']);
});
test('分類の変更は、To Doの分類と一緒に1回で書く', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, tabs('ToDo', '分類'), groupRows('name', '仕事', '家'), rows(row('a', '牛乳', { group: '家' }), row('b', '資料', { group: '仕事' })), ok]);
  await sheets.saveGroups(['仕事', '家'], { names: ['会社'], renames: { 仕事: '会社', 家: '' } });
  expect(writes(calls)).toHaveLength(1);
  const cell = (text) => [{ values: [{ userEnteredValue: { stringValue: text } }] }];
  expect(writes(calls)[0].body.requests).toEqual([
    { updateCells: { range: { sheetId: 8, startColumnIndex: 0, endColumnIndex: 1 }, rows: [...cell('name'), ...cell('会社')], fields: 'userEnteredValue' } },
    { updateCells: { range: { sheetId: 7, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 7, endColumnIndex: 8 }, rows: cell(''), fields: 'userEnteredValue' } },
    { updateCells: { range: { sheetId: 7, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 7, endColumnIndex: 8 }, rows: cell('会社'), fields: 'userEnteredValue' } },
  ]);
});
test('「分類」タブが無ければ、同じ1回の中で作る', async () => {
  storage.set('cs.sheetId', 'S');
  const calls = stubFetch([token, tabs('ToDo'), rows(), ok]);
  await sheets.saveGroups([], { names: ['仕事'], renames: {} });
  const [add, update] = writes(calls)[0].body.requests;
  expect(add.addSheet.properties.title).toBe('分類');
  expect(update.updateCells.range.sheetId).toBe(add.addSheet.properties.sheetId);
});
