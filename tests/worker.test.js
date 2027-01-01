import { test, expect, beforeEach, vi } from 'vitest';
import { handle } from '../worker/src/index.js';

const WORKER = 'https://login.example.workers.dev';
const SCOPES = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/drive.file';
let env;
let google; // 偽のGoogleに送られた内容と、返す応答

// Cloudflare KV のうち、Workerが使う操作だけを再現した入れ物です。
function fakeKV() {
  const data = new Map();
  const ttl = new Map();
  return {
    data, ttl,
    get: async (key) => data.get(key) ?? null,
    put: async (key, value, options) => { data.set(key, value); ttl.set(key, options?.expirationTtl); },
    delete: async (key) => { data.delete(key); },
  };
}
const idToken = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  env = {
    SESSIONS: fakeKV(),
    APP_ORIGIN: 'https://me.github.io',
    APP_URL: 'https://me.github.io/calendar-scheduler/',
    ALLOWED_EMAIL: 'me@example.com',
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'test-secret',
  };
  google = {
    sent: [],
    reply: () => json({ access_token: 'at', expires_in: 3599, refresh_token: 'rt', scope: SCOPES, id_token: idToken({ email: 'me@example.com', email_verified: true }) }),
  };
  vi.stubGlobal('fetch', async (url, init) => {
    google.sent.push({ url: String(url), body: Object.fromEntries(new URLSearchParams(init.body)) });
    return google.reply();
  });
});

const call = (path, init) => handle(new Request(WORKER + path, init), env);
const sessionKeys = () => [...env.SESSIONS.data.keys()].filter((k) => k.startsWith('session:'));
async function startState() {
  const response = await call('/auth/start');
  return new URL(response.headers.get('Location')).searchParams.get('state');
}
async function login() {
  const response = await call(`/auth/callback?code=c&state=${await startState()}`);
  return new URL(response.headers.get('Location')).hash.replace('#session=', '');
}
const token = (session, headers = {}) => call('/token', { method: 'POST', headers: { Authorization: `Session ${session}`, Origin: env.APP_ORIGIN, ...headers } });

test('/auth/start は必要な指定つきでGoogleへ送り、stateを5分だけ覚える', async () => {
  const response = await call('/auth/start');
  expect(response.status).toBe(302);
  const url = new URL(response.headers.get('Location'));
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  const q = Object.fromEntries(url.searchParams);
  expect(q).toMatchObject({
    client_id: 'cid', response_type: 'code', access_type: 'offline', prompt: 'consent',
    redirect_uri: `${WORKER}/auth/callback`,
    scope: 'openid email https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/drive.file',
  });
  expect(env.SESSIONS.ttl.get(`state:${q.state}`)).toBe(300);
});
test('state が一致しなければ 400 で、Googleへは問い合わせない', async () => {
  expect((await call('/auth/callback?code=c&state=bad')).status).toBe(400);
  expect((await call('/auth/callback?code=c')).status).toBe(400);
  expect(google.sent).toEqual([]);
});
test('正常ならKVに保存し、アプリのページへ #session= 付きで戻す', async () => {
  const response = await call(`/auth/callback?code=c&state=${await startState()}`);
  expect(response.status).toBe(302);
  const [, id] = response.headers.get('Location').match(/^https:\/\/me\.github\.io\/calendar-scheduler\/#session=([0-9a-f]{64})$/);
  expect(env.SESSIONS.data.get(`session:${id}`)).toBe('rt');
  expect(google.sent[0].body).toMatchObject({ code: 'c', grant_type: 'authorization_code', redirect_uri: `${WORKER}/auth/callback` });
});
test('同じ state は2回使えない', async () => {
  const state = await startState();
  await call(`/auth/callback?code=c&state=${state}`);
  expect((await call(`/auth/callback?code=c&state=${state}`)).status).toBe(400);
});
test.each([
  ['他人のemail', { email: 'other@example.com', email_verified: true }],
  ['未確認のemail', { email: 'me@example.com', email_verified: false }],
])('%sは 403 で、何も保存しない', async (_, claims) => {
  google.reply = () => json({ access_token: 'at', refresh_token: 'rt', scope: SCOPES, id_token: idToken(claims) });
  expect((await call(`/auth/callback?code=c&state=${await startState()}`)).status).toBe(403);
  expect(sessionKeys()).toEqual([]);
});
test('ALLOWED_EMAIL が未設定なら誰も通さない', async () => {
  delete env.ALLOWED_EMAIL;
  google.reply = () => json({ access_token: 'at', refresh_token: 'rt', scope: SCOPES, id_token: idToken({ email_verified: true }) });
  expect((await call(`/auth/callback?code=c&state=${await startState()}`)).status).toBe(403);
});
test('カレンダーなどの許可のチェックが外されていたら、保存せずに案内する', async () => {
  google.reply = () => json({ access_token: 'at', refresh_token: 'rt', scope: 'openid', id_token: idToken({ email: 'me@example.com', email_verified: true }) });
  const response = await call(`/auth/callback?code=c&state=${await startState()}`);
  expect(response.status).toBe(403);
  expect(await response.text()).toContain('チェック');
  expect(sessionKeys()).toEqual([]);
});
test('ログインを途中でやめたらアプリに戻す', async () => {
  const response = await call(`/auth/callback?error=access_denied&state=${await startState()}`);
  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe(env.APP_URL);
});
test('/token は新しい access_token だけを返し、refresh token は漏らさない', async () => {
  const session = await login();
  google.reply = () => json({ access_token: 'new', expires_in: 3599, scope: SCOPES });
  const response = await token(session);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ access_token: 'new', expires_in: 3599 });
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(env.APP_ORIGIN);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(google.sent.at(-1).body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'rt' });
});
test('セッションが無い・知らない場合は 401 relogin', async () => {
  for (const response of [await call('/token', { method: 'POST' }), await token('0'.repeat(64))]) {
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'relogin' });
  }
});
test('Googleが invalid_grant を返したら 401 relogin にし、セッションを消す', async () => {
  const session = await login();
  google.reply = () => json({ error: 'invalid_grant' }, 400);
  const response = await token(session);
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: 'relogin' });
  expect(sessionKeys()).toEqual([]);
});
test('Googleの一時的な不調ではログインを失わない', async () => {
  const session = await login();
  google.reply = () => new Response('oops', { status: 503 });
  expect((await token(session)).status).toBe(502);
  expect(sessionKeys()).toHaveLength(1);
});
test('/logout でセッションを消して 204', async () => {
  const session = await login();
  const response = await call('/logout', { method: 'POST', headers: { Authorization: `Session ${session}` } });
  expect(response.status).toBe(204);
  expect(sessionKeys()).toEqual([]);
});
test('別のサイトからの呼び出しにはCORSの許可を付けない', async () => {
  const response = await token(await login(), { Origin: 'https://evil.example' });
  expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
});
test('ブラウザの事前確認（OPTIONS）に答える', async () => {
  const ok = await call('/token', { method: 'OPTIONS', headers: { Origin: env.APP_ORIGIN } });
  expect(ok.status).toBe(204);
  expect(ok.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  const ng = await call('/token', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  expect(ng.headers.get('Access-Control-Allow-Origin')).toBeNull();
});
test('知らないURLや違うメソッドは 404', async () => {
  expect((await call('/')).status).toBe(404);
  expect((await call('/token')).status).toBe(404);
});
