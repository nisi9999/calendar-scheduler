// Googleのログインを保つための小さなサーバーです（Cloudflare Workers）。
// 役目はログインの更新と、メモと写真をNotionへ届ける中継（memos.js）です。予定やTo Doの中身はここを通りません。
//
// KV（SESSIONS）に入れるもの:
//   state:<文字列>   … ログイン開始時の合言葉。5分で自動的に消えます。
//   session:<64桁>   … Googleの refresh token。アプリには渡しません。

import { handleMemos } from './memos.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive.file',
];
const STATE_TTL_SECONDS = 300;

export default { fetch: handle };

export async function handle(request, env, context) {
  const { pathname } = new URL(request.url);
  if (/^\/memos(\/|$)/.test(pathname)) return withCors(await memos(request, env, context), request, env);
  switch (`${request.method} ${pathname}`) {
    case 'GET /auth/start':
      return startAuth(request, env);
    case 'GET /auth/callback':
      return finishAuth(request, env);
    case 'POST /token':
      return withCors(await issueToken(request, env), request, env);
    case 'POST /logout':
      return withCors(await logout(request, env), request, env);
    case 'OPTIONS /token':
    case 'OPTIONS /logout':
      return withCors(new Response(null, { status: 204 }), request, env);
    default:
      return new Response('Not Found', { status: 404 });
  }
}

/** Googleのログイン画面へ送ります。 */
async function startAuth(request, env) {
  const state = randomHex();
  await env.SESSIONS.put(`state:${state}`, '1', { expirationTtl: STATE_TTL_SECONDS });
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(request),
    response_type: 'code',
    scope: ['openid', 'email', ...API_SCOPES].join(' '),
    // この2つの指定で、ログインを保つための refresh token を毎回確実に受け取ります。
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return redirect(url.toString());
}

/** Googleから戻ってきたときの処理です。本人であることを確かめてからセッションを作ります。 */
async function finishAuth(request, env) {
  const params = new URL(request.url).searchParams;
  const stateKey = `state:${params.get('state')}`;
  if (!(await env.SESSIONS.get(stateKey))) {
    return page(400, 'ログインの有効時間が切れました。もう一度お試しください。', env);
  }
  await env.SESSIONS.delete(stateKey); // 合言葉は1回しか使えないようにします。

  if (params.get('error') || !params.get('code')) return redirect(env.APP_URL);

  const { ok, data } = await requestToken(env, {
    grant_type: 'authorization_code',
    code: params.get('code'),
    redirect_uri: redirectUri(request),
  });
  if (!ok || !data.refresh_token) {
    return page(502, 'Googleとの通信に失敗しました。もう一度お試しください。', env);
  }
  if (!isOwner(data.id_token, env)) {
    return page(403, 'このアカウントでは使えません。', env);
  }
  const granted = (data.scope ?? '').split(' ');
  if (!API_SCOPES.every((scope) => granted.includes(scope))) {
    return page(403, 'カレンダーとドライブの許可が必要です。許可の画面で、すべての項目にチェックを入れてください。', env);
  }

  const session = randomHex();
  await env.SESSIONS.put(`session:${session}`, data.refresh_token);
  // 「#」より後ろはサーバーに送られないため、途中の記録にセッションが残りません。
  return redirect(`${env.APP_URL}#session=${session}`);
}

/** アプリの求めに応じて、短時間だけ使える access token を発行します。 */
async function issueToken(request, env) {
  const key = sessionKey(request);
  const refreshToken = key && (await env.SESSIONS.get(key));
  if (!refreshToken) return json(401, { error: 'relogin' });

  const { ok, data } = await requestToken(env, { grant_type: 'refresh_token', refresh_token: refreshToken });
  if (ok) return json(200, { access_token: data.access_token, expires_in: data.expires_in });

  // invalid_grant は「許可が無効になった」という意味なので、ログインし直しが必要です。
  if (data.error === 'invalid_grant') {
    await env.SESSIONS.delete(key);
    return json(401, { error: 'relogin' });
  }
  // それ以外は一時的な不調とみなし、ログイン状態は残しておきます。
  return json(502, { error: 'google_unavailable' });
}

async function memos(request, env, context) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  const key = sessionKey(request);
  if (!key || !(await env.SESSIONS.get(key))) return json(401, { error: 'relogin' });
  const work = handleMemos(request, env);
  // アプリが途中で閉じられても、始めた書き込みは最後まで終わらせます。
  context?.waitUntil(work);
  const { status, body, response } = await work;
  if (response) return response;
  return body ? json(status, body) : new Response(null, { status });
}

async function logout(request, env) {
  const key = sessionKey(request);
  if (key) await env.SESSIONS.delete(key);
  return new Response(null, { status: 204 });
}

async function requestToken(env, params) {
  try {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        ...params,
      }).toString(),
    });
    return { ok: response.ok, data: await response.json() };
  } catch {
    return { ok: false, data: {} };
  }
}

/**
 * ログインした人が持ち主本人かどうかを確かめます。
 * id_token はGoogleから直接（HTTPSで）受け取ったものなので、中身を読むだけで信頼できます。
 */
function isOwner(idToken, env) {
  try {
    const payload = idToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const { email, email_verified: verified } = JSON.parse(atob(payload));
    return verified === true && email.toLowerCase() === env.ALLOWED_EMAIL.trim().toLowerCase();
  } catch {
    return false; // 読めない場合や設定漏れの場合は、安全のため通しません。
  }
}

function sessionKey(request) {
  const match = (request.headers.get('Authorization') ?? '').match(/^Session ([0-9a-f]{64})$/);
  return match && `session:${match[1]}`;
}

/** 自分のアプリからの呼び出しにだけ、ブラウザが結果を読める許可を付けます。 */
function withCors(response, request, env) {
  response.headers.set('Vary', 'Origin');
  if (request.headers.get('Origin') === env.APP_ORIGIN) {
    response.headers.set('Access-Control-Allow-Origin', env.APP_ORIGIN);
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
    response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.headers.set('Access-Control-Max-Age', '86400');
  }
  return response;
}

const redirectUri = (request) => `${new URL(request.url).origin}/auth/callback`;

const redirect = (location) =>
  new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

function page(status, message, env) {
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Calendar scheduler</title>
<body style="font:17px/1.7 system-ui;padding:3rem 1.5rem"><p>${message}</p><p><a href="${env.APP_URL}">アプリに戻る</a></p>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** 推測できない64桁の文字列を作ります。 */
function randomHex() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
