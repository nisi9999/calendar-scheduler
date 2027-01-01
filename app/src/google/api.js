// Google APIを呼ぶための共通部分です。
import { getAccessToken, ReloginRequired } from '../auth.js';

export class GoogleApiError extends Error {
  constructor(status, detail) {
    super(`Googleとの通信に失敗しました（${status}）${detail ? `：${detail}` : ''}`);
    this.name = 'GoogleApiError';
    this.status = status;
  }
}

/** トークンを付けて呼び出します。401なら1回だけトークンを取り直して再試行します。 */
export async function googleFetch(url, init = {}) {
  const send = async (options) => {
    const token = await getAccessToken(options);
    return fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  };
  let response = await send();
  if (response.status === 401) response = await send({ forceRefresh: true });
  if (response.status === 401) throw new ReloginRequired();
  return response;
}

/** JSONを送り、JSONを受け取ります。失敗した場合は GoogleApiError を投げます。 */
export async function googleJson(url, { method = 'GET', body } = {}) {
  const init = { method };
  if (body) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await googleFetch(url, init);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new GoogleApiError(response.status, detail?.error?.message);
  }
  return response.status === 204 ? null : response.json();
}
