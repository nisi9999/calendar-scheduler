import { test, expect, beforeEach, vi } from 'vitest';

let memos;
let server; // path → 応答を返す関数
let sent;
const stored = new Map();
vi.stubGlobal('localStorage', {
  getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k),
});
const reply = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const listed = (id, title = '題', editedAt = '2027-01-01T00:00:00Z') => ({ id, title, editedAt, url: `https://n/${id}` });

async function restart() {
  vi.resetModules();
  memos = await import('../app/src/memos.js');
}
beforeEach(async () => {
  stored.clear();
  stored.set('cs.session', 's');
  sent = [];
  server = () => reply(500, {});
  vi.stubGlobal('fetch', async (url, init = {}) => {
    const call = { method: init.method, path: new URL(url).pathname, body: init.body && JSON.parse(init.body) };
    sent.push(call);
    return server(call);
  });
  await restart();
});
async function opened(text = 'a') {
  server = ({ method }) => (method === 'GET' ? reply(200, { ...listed('m1'), text, editable: true }) : reply(500, {}));
  const memo = await memos.openMemo('m1');
  sent = [];
  return memo;
}

test('新しいメモは、書くまで保存も一覧への表示もしない', async () => {
  const memo = memos.createMemo();
  await memos.saveMemo(memo);
  expect(sent).toEqual([]);
  expect(memos.listMemos()).toEqual([]);
});
test('新しいメモを保存すると、次からは同じページを書き換える', async () => {
  const memo = memos.createMemo();
  memos.editMemo(memo, { title: 'T', text: 'a' });
  server = () => reply(200, listed('m9', 'T'));
  await memos.saveMemo(memo);
  memos.editMemo(memo, { text: 'ab' });
  await memos.saveMemo(memo);
  expect(sent.map((c) => [c.method, c.path])).toEqual([['POST', '/memos'], ['PUT', '/memos/m9']]);
  expect(sent[1].body).toEqual({ title: 'T', text: 'ab', base: { title: 'T', text: 'a' } });
  expect(memos.isUnsaved(memo)).toBe(false);
  expect(memos.listMemos().map((m) => m.id)).toEqual(['m9']);
});
test('保存できなかった内容は、アプリを開き直しても残っていて、後から送れる', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: '電車で書いた' });
  await expect(memos.saveMemo(memo)).rejects.toThrow();
  await restart();
  expect(memos.unsavedCount()).toBe(1);
  expect((await memos.openMemo('m1')).text).toBe('電車で書いた');
  sent = [];
  server = () => reply(200, listed('m1'));
  await memos.saveUnsaved();
  expect(sent[0].body).toMatchObject({ text: '電車で書いた', base: { text: 'a' } });
  expect(memos.unsavedCount()).toBe(0);
});
test('送っている間に書き足した分も、続けて保存する', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: 'ab' });
  let times = 0;
  server = () => { if (times++ === 0) memos.editMemo(memo, { text: 'abc' }); return reply(200, listed('m1')); };
  await Promise.all([memos.saveMemo(memo), memos.saveMemo(memo)]);
  expect(sent.map((c) => [c.body.base.text, c.body.text])).toEqual([['a', 'ab'], ['ab', 'abc']]);
  expect(memos.isUnsaved(memo)).toBe(false);
});
test('Notion側でも変わっていたら、両方を残す', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: '手元' });
  server = ({ method }) => ({
    PUT: () => reply(409, { error: 'conflict' }),
    GET: () => reply(200, { ...listed('m1'), text: 'Notion', editable: true }),
    POST: () => reply(200, listed('m2', '題（手元の控え）')),
  })[method]();
  expect(await memos.saveMemo(memo)).toBe('conflict');
  expect(memo.text).toBe('Notion');
  expect(sent.find((c) => c.method === 'POST').body).toEqual({ title: '題（手元の控え）', text: '手元' });
  expect(memos.unsavedCount()).toBe(0);
});
test('衝突したあとNotionを読めなくても、手元の内容は失わない', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: '手元' });
  server = ({ method }) => (method === 'PUT' ? reply(409, { error: 'conflict' }) : reply(502, { error: 'notion_unavailable' }));
  await expect(memos.saveMemo(memo)).rejects.toThrow();
  await restart();
  expect(memos.listMemos().some((m) => m.unsaved)).toBe(true);
  expect(stored.get('cs.memoDrafts')).toContain('手元');
});
test('Notionで消されていたら、新しいメモとして残す', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: '手元' });
  server = ({ method }) => (method === 'PUT' ? reply(404, { error: 'not_found' }) : reply(200, listed('m3')));
  await memos.saveMemo(memo);
  expect(sent.at(-1)).toMatchObject({ method: 'POST', body: { text: '手元' } });
  expect(memo.id).toBe('m3');
});
test('途中まで書けて失敗したら、次はNotionに今ある内容から続ける', async () => {
  const memo = memos.createMemo();
  memos.editMemo(memo, { text: 'a\nb' });
  server = () => reply(502, { error: 'partial', id: 'm5', text: 'a' });
  await expect(memos.saveMemo(memo)).rejects.toThrow();
  server = () => reply(200, listed('m5'));
  await memos.saveMemo(memo);
  expect(sent.at(-1)).toMatchObject({ method: 'PUT', path: '/memos/m5', body: { text: 'a\nb', base: { text: 'a' } } });
});
test('一覧には、まだ送れていない新しいメモが先頭に出る', async () => {
  server = ({ method }) => (method === 'GET' ? reply(200, { memos: [listed('m1')] }) : reply(500, {}));
  await memos.loadMemos();
  memos.editMemo(memos.createMemo(), { text: 'x' });
  expect(memos.listMemos().map((m) => [m.id, m.unsaved])).toEqual([[null, true], ['m1', false]]);
});
test('開いているメモは、書きかけでなければ新しい内容に入れ替わる', async () => {
  const memo = await opened('古い');
  server = ({ path }) => (path === '/memos'
    ? reply(200, { memos: [listed('m1', '題', '2027-01-02T00:00:00Z')] })
    : reply(200, { ...listed('m1', '題', '2027-01-02T00:00:00Z'), text: '新しい', editable: true }));
  await memos.loadMemos();
  expect(memo.text).toBe('新しい');
});
test('読み直している間に書き始めたら、書いた方を残す', async () => {
  const memo = await opened('古い');
  server = ({ path }) => {
    if (path === '/memos') return reply(200, { memos: [listed('m1', '題', '2027-01-02T00:00:00Z')] });
    memos.editMemo(memo, { text: '書き始めた' });
    return reply(200, { ...listed('m1'), text: '新しい', editable: true });
  };
  await memos.loadMemos();
  expect(memo.text).toBe('書き始めた');
  expect(memo.base.text).toBe('古い');
});
test('削除すると一覧と端末の控えから消える。未送信のメモは通信せずに消せる', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: 'x' });
  server = () => reply(204);
  await memos.removeMemo(memo);
  expect(sent.map((c) => c.method)).toEqual(['DELETE']);
  const fresh = memos.createMemo();
  memos.editMemo(fresh, { text: 'y' });
  await memos.removeMemo(fresh);
  expect(sent).toHaveLength(1);
  expect([memos.listMemos(), memos.unsavedCount()]).toEqual([[], 0]);
});
test('ログインが切れていたら、控えを残したままログインし直しを求める', async () => {
  const memo = await opened();
  memos.editMemo(memo, { text: 'x' });
  server = () => reply(401, { error: 'relogin' });
  await expect(memos.saveMemo(memo)).rejects.toMatchObject({ name: 'ReloginRequired' });
  expect(memos.unsavedCount()).toBe(1);
});
test('準備がまだのときは、それが分かるエラーにする', async () => {
  server = () => reply(503, { error: 'not_configured' });
  await expect(memos.loadMemos()).rejects.toThrow('準備');
});
