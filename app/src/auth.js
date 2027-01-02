// ログイン状態の管理です。
// 端末には「セッション」だけを保存し、Googleのトークンはメモリ上にだけ置きます。
import { WORKER_URL } from './config.js';

const SESSION_KEY = 'cs.session';
// 期限ぎりぎりで使って失敗しないよう、60秒の余裕を見て取り直します。
const EXPIRY_MARGIN_MS = 60 * 1000;

/** ログインし直しが必要なときに投げるエラーです。 */
export class ReloginRequired extends Error {
  constructor() {
    super('ログインが切れました');
    this.name = 'ReloginRequired';
  }
}

let cached = null; // { token, expiresAt }
let pending = null; // 問い合わせ中のPromise

/** ログイン直後のURLに付いてくるセッションを保存し、URLからは消します。 */
export function captureSessionFromHash() {
  const match = location.hash.match(/^#session=(\w+)$/);
  if (!match) return false;
  localStorage.setItem(SESSION_KEY, match[1]);
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}

export function hasSession() {
  return localStorage.getItem(SESSION_KEY) !== null;
}

export function startLogin() {
  location.href = `${WORKER_URL}/auth/start`;
}

/** 使えるトークンを返します。forceRefresh を true にすると、手元のものを捨てて取り直します。 */
export async function getAccessToken({ forceRefresh = false } = {}) {
  if (forceRefresh) cached = null;
  if (cached && Date.now() < cached.expiresAt - EXPIRY_MARGIN_MS) return cached.token;
  // 同時に何か所から呼ばれても、問い合わせは1回で済ませます。
  pending ??= requestToken().finally(() => { pending = null; });
  return pending;
}

async function requestToken() {
  if (!hasSession()) throw new ReloginRequired();
  const response = await callWorker('/token');
  if (response.status === 401) {
    expireSession();
    throw new ReloginRequired();
  }
  if (!response.ok) throw new Error('ログインの確認ができませんでした。少し待ってからお試しください');
  const { access_token: token, expires_in: seconds } = await response.json();
  cached = { token, expiresAt: Date.now() + seconds * 1000 };
  return token;
}

export async function logout() {
  try {
    await callWorker('/logout');
  } catch {
    // 通信できなくても、この端末からは必ずログアウトします。
  }
  cached = null;
  localStorage.removeItem(SESSION_KEY);
}

/** ログインが切れたと分かったときに、この端末のセッションを消します。 */
export function expireSession() {
  cached = null;
  localStorage.removeItem(SESSION_KEY);
}

/** ログイン用サーバーを、セッションを付けて呼び出します。body は、写真（Blob）ならそのまま、それ以外はJSONにして送ります。 */
export function callWorker(path, { method = 'POST', body } = {}) {
  const isFile = body instanceof Blob;
  return fetch(WORKER_URL + path, {
    method,
    headers: {
      Authorization: `Session ${localStorage.getItem(SESSION_KEY)}`,
      ...(body && { 'Content-Type': isFile ? body.type : 'application/json' }),
    },
    ...(body && { body: isFile ? body : JSON.stringify(body) }),
  });
}
