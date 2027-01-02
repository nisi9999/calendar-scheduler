import { test, expect, beforeEach, vi } from 'vitest';
import { handle } from '../worker/src/index.js';
import { fakeNotion, paragraph, picture, SOURCE } from '../dev/fake-notion.mjs';

const SESSION = 'a'.repeat(64);
let env;
let notion;

beforeEach(() => {
  notion = fakeNotion();
  vi.stubGlobal('fetch', notion.fetch);
  const kv = new Map([[`session:${SESSION}`, 'rt']]);
  env = {
    SESSIONS: { get: async (key) => kv.get(key) ?? null },
    APP_ORIGIN: 'https://me.github.io', NOTION_TOKEN: 'notion-token', NOTION_MEMO_SOURCE: SOURCE,
  };
});

async function call(method, path, body, session = SESSION) {
  const response = await handle(new Request(`https://w.example${path}`, {
    method, headers: { Authorization: `Session ${session}`, Origin: env.APP_ORIGIN }, body: body && JSON.stringify(body),
  }), env);
  return { status: response.status, headers: response.headers, body: response.status === 204 ? null : await response.json() };
}
const memo = (...lines) => notion.add('買い物', lines.map(paragraph));
const save = (id, before, after, title = '買い物') => call('PUT', `/memos/${id}`, { title, text: after, base: { title: '買い物', text: before } });

test('ログインしていなければ 401 で、Notionには触れない', async () => {
  const id = memo('秘密');
  for (const [method, path] of [['GET', '/memos'], ['POST', '/memos'], ['GET', `/memos/${id}`], ['PUT', `/memos/${id}`], ['DELETE', `/memos/${id}`]]) {
    const { status, body } = await call(method, path, method === 'GET' ? undefined : {}, 'b'.repeat(64));
    expect([status, body]).toEqual([401, { error: 'relogin' }]);
  }
  expect(notion.calls).toEqual([]);
});
test('Notionの準備がまだなら not_configured', async () => {
  delete env.NOTION_TOKEN;
  expect(await call('GET', '/memos')).toMatchObject({ status: 503, body: { error: 'not_configured' } });
});
test('保存先の外にあるページは、読むことも変えることもできない', async () => {
  const id = notion.add('日記', [paragraph('別の場所')], '00000000-0000-4000-8000-0000000000ff');
  expect((await call('GET', `/memos/${id}`)).status).toBe(404);
  expect((await save(id, '別の場所', 'x')).status).toBe(404);
  expect((await call('DELETE', `/memos/${id}`)).status).toBe(404);
  expect(notion.calls).toEqual([]);
});
test('一覧は新しい順', async () => {
  const a = memo('1');
  const b = notion.add('旅行');
  const { body } = await call('GET', '/memos');
  expect(body.memos.map((m) => [m.id, m.title])).toEqual([[b, '旅行'], [a, '買い物']]);
  expect(body.memos[0]).toMatchObject({ url: expect.stringContaining('https://'), editedAt: expect.any(String) });
});
test('記号・空行・行頭の空白・絵文字を、打ったとおりに保存して読み出せる', async () => {
  const text = '# 見出し風\n\n\n- [ ] *牛乳* <b>\n  字下げ\\n\t$1\n👨‍👩‍👧 https://example.com/?a=1&b=2\n';
  const { status, body } = await call('POST', '/memos', { title: '# 記号', text });
  expect(status).toBe(200);
  expect((await call('GET', `/memos/${body.id}`)).body).toMatchObject({ title: '# 記号', text, editable: true });
});
test('2000文字を超える行も、絵文字を途中で切らずに保存できる', async () => {
  const text = `${'あ'.repeat(1999)}😀${'い'.repeat(3000)}`;
  const { body } = await call('POST', '/memos', { title: '', text });
  expect((await call('GET', `/memos/${body.id}`)).body.text).toBe(text);
  for (const item of notion.pages.get(body.id).blocks[0].paragraph.rich_text) expect(item.plain_text.isWellFormed()).toBe(true);
});
test('100行を超えても順番どおりに保存し、全部読み出せる', async () => {
  const text = Array.from({ length: 250 }, (_, i) => `${i}`).join('\n');
  const { body } = await call('POST', '/memos', { title: '長い', text });
  expect((await call('GET', `/memos/${body.id}`)).body.text).toBe(text);
});
test('1行だけ変えたら、その行だけを書き換える', async () => {
  const id = memo('a', 'b', 'c');
  expect((await save(id, 'a\nb\nc', 'a\nB\nc')).status).toBe(200);
  expect(notion.lines(id)).toEqual(['a', 'B', 'c']);
  expect(notion.calls).toHaveLength(1);
});
test.each([
  ['先頭に足す', 'a\nb', 'x\ny\na\nb'],
  ['途中に足す', 'a\nb', 'a\nx\ny\nb'],
  ['末尾に足す', 'a', 'a\n\nb'],
  ['減らす', 'a\nb\nc\nd', 'a\nd'],
  ['全部消す', 'a\nb', ''],
  ['空から書く', '', 'a\nb'],
  ['同じ行が並ぶ', 'a\na\na', 'a\na'],
  ['大きく増やす', 'a\nz', `a\n${'x\n'.repeat(230)}z`],
  ['大きく減らす', `a\n${'x\n'.repeat(60)}z`, 'a\nz'],
  ['大きく変える', 'x\n'.repeat(120), 'y\n'.repeat(130)],
])('%s', async (_, before, after) => {
  const id = before ? memo(...before.split('\n')) : memo();
  expect((await save(id, before, after)).status).toBe(200);
  expect((await call('GET', `/memos/${id}`)).body.text).toBe(after);
  // 無料枠では1回の呼び出しで外部に50回までしか通信できません。
  expect(notion.calls.length).toBeLessThan(25);
});
test('題名だけの変更では本文に触れない', async () => {
  const id = memo('a');
  expect((await save(id, 'a', 'a', '新しい題名')).body.title).toBe('新しい題名');
  expect(notion.calls.map((c) => c.path)).toEqual([`/pages/${id}`]);
});
test('Notion側で本文が変わっていたら、何も書かずに 409', async () => {
  const id = memo('Notionで直した');
  expect(await save(id, '元', '手元で直した')).toMatchObject({ status: 409, body: { error: 'conflict' } });
  expect(notion.calls).toEqual([]);
});
test('前回の保存が届いていて返事だけ届かなかった場合は、衝突にしない', async () => {
  const id = memo('新');
  expect((await save(id, '元', '新')).status).toBe(200);
});
test.each([
  ['太字', { type: 'paragraph', paragraph: { rich_text: [{ text: { content: '太字' }, annotations: { bold: true } }] } }],
  ['箇条書き', { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ text: { content: '項目' } }] } }],
  ['区切り線', { type: 'divider', divider: {} }],
])('%sがあるページは読むだけにして、壊さない', async (_, special) => {
  const id = notion.add('買い物', [paragraph('a'), special]);
  const { body } = await call('GET', `/memos/${id}`);
  expect(body.editable).toBe(false);
  expect((await save(id, body.text, 'x')).status).toBe(409);
  expect(notion.calls).toEqual([]);
});
test('途中で失敗したら、Notionに今ある内容を添えて返す', async () => {
  const id = memo('a', 'b');
  notion.fail.next = (method) => (method === 'DELETE' ? new Response('{}', { status: 500 }) : null);
  const { status, body } = await save(id, 'a\nb', 'A');
  expect([status, body]).toEqual([502, { error: 'partial', id, text: 'A\nb' }]);
});
test('新しいメモの続きが書けなかったら、できたページのidを返す', async () => {
  const text = Array.from({ length: 150 }, (_, i) => `${i}`).join('\n');
  notion.fail.next = (method, path) => (method === 'PATCH' && path.endsWith('/children') ? new Response('{}', { status: 500 }) : null);
  const { status, body } = await call('POST', '/memos', { title: '', text });
  expect(status).toBe(502);
  expect(body).toMatchObject({ error: 'partial', text: text.split('\n').slice(0, 100).join('\n') });
  expect(notion.pages.has(body.id)).toBe(true);
});
test('混み合っていたら、言われた秒数だけ待ってやり直す', async () => {
  let busy = 1;
  notion.fail.next = () => (busy-- > 0 ? new Response('{}', { status: 429, headers: { 'Retry-After': '0' } }) : null);
  expect((await call('GET', '/memos')).status).toBe(200);
});
test('トークンが無効なら notion_access', async () => {
  env.NOTION_TOKEN = 'old';
  expect(await call('GET', '/memos')).toMatchObject({ status: 502, body: { error: 'notion_access' } });
});
test('削除はゴミ箱へ移すだけで、一覧からは消える', async () => {
  const id = memo('a');
  expect((await call('DELETE', `/memos/${id}`)).status).toBe(204);
  expect(notion.pages.get(id).page.in_trash).toBe(true);
  expect((await call('GET', '/memos')).body.memos).toEqual([]);
  expect((await call('GET', `/memos/${id}`)).status).toBe(404);
});
test('長すぎる内容やおかしな内容は断る', async () => {
  expect((await call('POST', '/memos', { title: '', text: 'あ'.repeat(100_001) })).status).toBe(413);
  expect((await call('POST', '/memos', { title: '', text: '\n'.repeat(1000) })).status).toBe(413);
  expect((await call('POST', '/memos', { text: 1 })).status).toBe(400);
  expect((await call('GET', '/memos/users')).status).toBe(404);
});
test('ブラウザの事前確認に答え、別のサイトには許可しない', async () => {
  const ask = (origin) => handle(new Request('https://w.example/memos/x', { method: 'OPTIONS', headers: { Origin: origin } }), env);
  const ok = await ask(env.APP_ORIGIN);
  expect(ok.status).toBe(204);
  expect(ok.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
  expect(ok.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  expect((await ask('https://evil.example')).headers.get('Access-Control-Allow-Origin')).toBeNull();
});

const types = (id) => notion.pages.get(id).blocks.map((b) => b.type);
test('写真があるメモは、写真を別に返し、文字を書ける', async () => {
  const id = notion.add('買い物', [paragraph('a'), picture(), paragraph('b')]);
  const photo = notion.pages.get(id).blocks[1].id;
  expect((await call('GET', `/memos/${id}`)).body).toMatchObject({ text: 'a\nb', editable: true, photos: [{ id: photo }] });
  expect((await save(id, 'a\nb', 'a\nx\nb!')).status).toBe(200);
  expect((await call('GET', `/memos/${id}`)).body).toMatchObject({ text: 'a\nx\nb!', photos: [{ id: photo }] });
});
test('写真だけのメモに書くと、文字は写真の前に入る', async () => {
  const id = notion.add('買い物', [picture()]);
  expect((await save(id, '', 'a\nb')).status).toBe(200);
  expect(types(id)).toEqual(['paragraph', 'paragraph', 'image']);
});
test('飾りのあるメモの写真も、別に返す', async () => {
  const id = notion.add('買い物', [{ type: 'divider', divider: {} }, picture()]);
  expect((await call('GET', `/memos/${id}`)).body).toMatchObject({ text: '［文字以外の内容］', editable: false, photos: [{}] });
});
test.each([
  ['大きく変える', 'x\n'.repeat(40), 'y\n'.repeat(50)],
  ['全部消す', 'x\n'.repeat(40), ''],
  ['増やしながら変える', 'x\n'.repeat(20), 'z\n'.repeat(150)],
])('写真があるメモを%sときは、写真を残したまま少しずつ書き換える', async (_, before, after) => {
  const id = notion.add('買い物', [...before.split('\n').map(paragraph), picture()]);
  let text = before;
  let times = 0;
  while (text !== after && times++ < 10) {
    const from = notion.calls.length;
    const { status, body } = await save(id, text, after);
    expect(status).toBe(200);
    // 無料枠の「外部への通信50回まで」に収まるよう、1回の書き込みを抑えます。
    expect(notion.calls.length - from).toBeLessThan(25);
    text = body.text ?? after;
  }
  expect((await call('GET', `/memos/${id}`)).body).toMatchObject({ text: after, photos: [{}] });
  expect(types(id).at(-1)).toBe('image');
});

const send = (path, { method = 'GET', body, session = SESSION, type = 'image/jpeg' } = {}) => handle(new Request(`https://w.example${path}`, {
  method, body, headers: { Authorization: `Session ${session}`, Origin: env.APP_ORIGIN, ...(body && { 'Content-Type': type }) },
}), env);
const upload = (id, name = 'photo-1', options) => send(`/memos/${id}/photos?name=${name}`, { method: 'POST', body: new Uint8Array([1, 2, 3]), ...options });
test('写真を送ると、メモの最後に入り、同じ中身を読み出せる', async () => {
  const id = memo('a');
  const response = await upload(id);
  expect(response.status).toBe(200);
  const { photo, editedAt } = await response.json();
  expect(editedAt).toBe(notion.pages.get(id).page.last_edited_time);
  expect((await call('GET', `/memos/${id}`)).body).toMatchObject({ text: 'a', photos: [photo] });
  const image = await send(`/memos/${id}/photos/${photo.id}`);
  expect([image.status, image.headers.get('Content-Type'), image.headers.get('Access-Control-Allow-Origin')]).toEqual([200, 'image/jpeg', env.APP_ORIGIN]);
  expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([1, 2, 3]);
});
test('返事が届かず同じ写真をもう一度送っても、二重に入らない', async () => {
  const id = memo('a');
  const first = await (await upload(id)).json();
  const second = await (await upload(id)).json();
  await upload(id, 'photo-2');
  expect(second.photo).toEqual(first.photo);
  expect(types(id)).toEqual(['paragraph', 'image', 'image']);
});
test('写真を消すと、その写真だけが消える。文字の段落は写真として消せない', async () => {
  const id = memo('a');
  const { photo } = await (await upload(id)).json();
  const text = notion.pages.get(id).blocks[0].id;
  expect((await send(`/memos/${id}/photos/${text}`, { method: 'DELETE' })).status).toBe(404);
  expect((await send(`/memos/${id}/photos/${photo.id}`, { method: 'DELETE' })).status).toBe(204);
  expect(types(id)).toEqual(['paragraph']);
});
test('ほかのメモや、保存先の外の写真には触れない', async () => {
  const id = memo('a');
  const other = notion.add('別', [picture()]);
  const outside = notion.add('日記', [picture()], '00000000-0000-4000-8000-0000000000ff');
  for (const [page, owner] of [[id, other], [outside, outside]]) {
    for (const method of ['GET', 'DELETE']) {
      expect((await send(`/memos/${page}/photos/${notion.pages.get(owner).blocks[0].id}`, { method })).status).toBe(404);
    }
  }
  expect((await upload(outside)).status).toBe(404);
  expect(notion.calls).toEqual([]);
});
test('ログインしていなければ、写真も 401', async () => {
  const id = memo('a');
  expect((await upload(id, 'photo-1', { session: 'b'.repeat(64) })).status).toBe(401);
  expect(notion.calls).toEqual([]);
});
test('大きすぎる写真や、写真でないものは断る', async () => {
  const id = memo('a');
  expect((await upload(id, 'photo-1', { body: new Uint8Array(5 * 1024 * 1024 + 1) })).status).toBe(413);
  expect((await upload(id, 'photo-1', { type: 'text/html' })).status).toBe(400);
  expect((await upload(id, '..%2Fx')).status).toBe(400);
  expect(notion.calls).toEqual([]);
});
