import { vi } from 'vitest';

/** ブラウザの localStorage の代わりです。 */
export function stubStorage() {
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  });
  return data;
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/**
 * fetch を差し替えます。routes は [URLに含まれる文字列 or 正規表現, 応答を返す関数] の並びです。
 * 呼び出しの記録を返します。
 */
export function stubFetch(routes) {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init = {}) => {
    const call = { url: decodeURIComponent(String(url)), method: init.method ?? 'GET', headers: new Headers(init.headers) };
    call.body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
    calls.push(call);
    const route = routes.find(([pattern]) => (pattern instanceof RegExp ? pattern.test(`${call.method} ${call.url}`) : call.url.includes(pattern)));
    if (!route) throw new Error(`想定していない呼び出しです: ${call.method} ${call.url}`);
    return route[1](call);
  });
  return calls;
}
