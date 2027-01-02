import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, json } from './helpers.js';

vi.mock('../app/src/auth.js', () => ({ getAccessToken: async () => 't', ReloginRequired: class extends Error {} }));
let calls;
let exported;
let broken; // 失敗させる操作
let stored;
beforeEach(() => {
  stored = stubStorage();
  calls = [];
  exported = '\ufeff________________\r\n\r\n設備点検のお知らせ\r\n日時: 1月18日\u00a0(月)  \r\n\r\n';
  broken = null;
  vi.stubGlobal('fetch', async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ name: `${method} ${pathname.replace(/^.*\/drive\/v3/, '')}`, params: searchParams, init });
    if (broken === method) return json({ error: { message: 'だめ' } }, 500);
    if (method === 'POST') return json({ id: 'doc1' });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return new Response(exported);
  });
});
const { readPhotoText } = await import('../app/src/google/ocr.js');
const photo = new Blob(['絵'], { type: 'image/jpeg' });
const names = () => calls.map((c) => c.name);

test('写真をドキュメントに変換して文字を読み、変換したファイルを消す', async () => {
  expect(await readPhotoText(photo)).toBe('設備点検のお知らせ\n日時: 1月18日 (月)');
  expect(names()).toEqual(['POST /files', 'GET /files/doc1/export', 'DELETE /files/doc1']);
  const [create] = calls;
  expect(Object.fromEntries(create.params)).toMatchObject({ uploadType: 'multipart', ocrLanguage: 'ja' });
  const body = await create.init.body.text();
  const boundary = create.init.headers['Content-Type'].match(/^multipart\/related; boundary=(.+)$/)[1];
  expect(body.startsWith(`--${boundary}\r\n`)).toBe(true);
  expect(body.endsWith(`\r\n--${boundary}--`)).toBe(true);
  expect(body).toContain('application/vnd.google-apps.document');
  expect(body).toContain('Content-Type: image/jpeg\r\n\r\n絵\r\n');
});
test('文字が無ければ空を返す', async () => {
  exported = '\ufeff________________\r\n\r\n';
  expect(await readPhotoText(photo)).toBe('');
});
test('文字を読めなくても、変換したファイルは消す', async () => {
  broken = 'GET';
  await expect(readPhotoText(photo)).rejects.toThrow('だめ');
  expect(names().at(-1)).toBe('DELETE /files/doc1');
});
test('消せなかったファイルは覚えておき、次に読み取るときに消す', async () => {
  broken = 'DELETE';
  expect(await readPhotoText(photo)).toContain('お知らせ');
  expect(stored.get('cs.ocrLeftovers')).toBe('["doc1"]');
  broken = null;
  calls.length = 0;
  await readPhotoText(photo);
  expect(names().filter((name) => name === 'DELETE /files/doc1')).toHaveLength(2);
  expect(stored.get('cs.ocrLeftovers')).toBe('[]');
});
