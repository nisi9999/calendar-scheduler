import { test, expect, beforeEach, vi } from 'vitest';
import { stubStorage, stubFetch, json } from './helpers.js';

let storage, auth, api;
beforeEach(async () => {
  vi.resetModules(); // メモリ上のトークンをテストごとに空に戻します。
  vi.useRealTimers();
  storage = stubStorage();
  auth = await import('../app/src/auth.js');
  api = await import('../app/src/google/api.js');
});
const tokens = () => { let n = 0; return ['/token', () => json({ access_token: `t${++n}`, expires_in: 3600 })]; };
const tokenCalls = (calls) => calls.filter((c) => c.url.endsWith('/token')).length;

test('#session= を拾って保存し、URLから消す', () => {
  const replaceState = vi.fn();
  vi.stubGlobal('location', { hash: '#session=abc', pathname: '/app/', search: '' });
  vi.stubGlobal('history', { replaceState });
  expect(auth.hasSession()).toBe(false);
  expect(auth.captureSessionFromHash()).toBe(true);
  expect(auth.hasSession()).toBe(true);
  expect(replaceState).toHaveBeenCalledWith(null, '', '/app/');
});
test('#session= が無ければ何もしない', () => {
  vi.stubGlobal('location', { hash: '', pathname: '/', search: '' });
  expect(auth.captureSessionFromHash()).toBe(false);
});
test('トークンは使い回し、期限の60秒前になったら取り直す', async () => {
  vi.useFakeTimers();
  storage.set('cs.session', 'abc');
  const calls = stubFetch([tokens()]);
  expect(await auth.getAccessToken()).toBe('t1');
  vi.advanceTimersByTime(3539_000);
  expect(await auth.getAccessToken()).toBe('t1');
  vi.advanceTimersByTime(2_000);
  expect(await auth.getAccessToken()).toBe('t2');
  expect(calls[0].headers.get('Authorization')).toBe('Session abc');
});
test('同時に何度求められても問い合わせは1回', async () => {
  storage.set('cs.session', 'abc');
  const calls = stubFetch([tokens()]);
  await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
  expect(tokenCalls(calls)).toBe(1);
});
test('Workerが relogin を返したら ReloginRequired、セッションも消す', async () => {
  storage.set('cs.session', 'abc');
  stubFetch([['/token', () => json({ error: 'relogin' }, 401)]]);
  await expect(auth.getAccessToken()).rejects.toBeInstanceOf(auth.ReloginRequired);
  expect(auth.hasSession()).toBe(false);
});
test('セッションが無ければ問い合わせずに ReloginRequired', async () => {
  const calls = stubFetch([]);
  await expect(auth.getAccessToken()).rejects.toBeInstanceOf(auth.ReloginRequired);
  expect(calls).toEqual([]);
});
test('Workerの一時的な不調ではログイン状態を残す', async () => {
  storage.set('cs.session', 'abc');
  stubFetch([['/token', () => json({}, 502)]]);
  const error = await auth.getAccessToken().catch((e) => e);
  expect(error).not.toBeInstanceOf(auth.ReloginRequired);
  expect(auth.hasSession()).toBe(true);
});
test('logout は通信できなくても端末のログインを消す', async () => {
  storage.set('cs.session', 'abc');
  vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
  await auth.logout();
  expect(auth.hasSession()).toBe(false);
});

test('Googleが401を返したら1回だけ取り直して成功する', async () => {
  storage.set('cs.session', 'abc');
  const calls = stubFetch([tokens(), ['googleapis', (c) => (c.headers.get('Authorization') === 'Bearer t2' ? json({ ok: 1 }) : json({}, 401))]]);
  expect((await api.googleFetch('https://www.googleapis.com/x')).status).toBe(200);
  expect(tokenCalls(calls)).toBe(2);
});
test('取り直しても401なら ReloginRequired（それ以上は繰り返さない）', async () => {
  storage.set('cs.session', 'abc');
  const calls = stubFetch([tokens(), ['googleapis', () => json({}, 401)]]);
  await expect(api.googleFetch('https://www.googleapis.com/x')).rejects.toBeInstanceOf(auth.ReloginRequired);
  expect(calls).toHaveLength(4);
});
test('googleJson は失敗の理由とステータスを持つエラーを投げる', async () => {
  storage.set('cs.session', 'abc');
  stubFetch([tokens(), ['googleapis', () => json({ error: { message: 'だめ' } }, 403)]]);
  await expect(api.googleJson('https://www.googleapis.com/x')).rejects.toMatchObject({ status: 403, message: expect.stringContaining('だめ') });
});
