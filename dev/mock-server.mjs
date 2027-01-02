// 手元で画面を確かめるための開発用サーバーです（公開はしません）。
// 本物のGoogleの代わりに、メモリ上の予定とTo Doを返します。再起動すると元に戻ります。
//   node dev/mock-server.mjs  →  http://localhost:8788
//   /__dev/expire   … ログイン切れを再現します
//   /__dev/state    … 保存されている中身と、変更の記録を見ます
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandDates } from '../app/src/logic/recurrence.js';
import { handle } from '../worker/src/index.js';
import { fakeNotion, paragraph, SOURCE } from './fake-notion.mjs';
import { toRange, toYmd, jstDate, addDays } from '../app/src/logic/time.js';

const PORT = Number(process.env.PORT ?? 8788);
const APP = fileURLToPath(new URL('../app/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const STARTED = Date.now();
const ME = 'me@example.com';

const today = toYmd(new Date());
const day = (n) => addDays(today, n);
const timed = (from, s, to, e) => ({ start: { dateTime: `${day(from)}T${s}:00+09:00` }, end: { dateTime: `${day(to)}T${e}:00+09:00` } });
const mine = { organizer: { self: true }, creator: { email: ME }, htmlLink: 'https://calendar.google.com/' };

const calendars = [
  { id: ME, summary: ME, primary: true, accessRole: 'owner', defaultReminders: [{ method: 'popup', minutes: 30 }] },
  { id: 'work', summary: '仕事', accessRole: 'owner' },
  { id: 'holiday', summary: '日本の祝日', accessRole: 'reader' },
];
const events = {
  [ME]: [
    { id: 'move', summary: '夜行バスで移動', ...timed(3, '19:30', 4, '00:30'), ...mine },
    { id: 'car', summary: '点検 引き渡し', location: '販売店', ...timed(7, '17:00', 7, '18:00'), ...mine },
    { id: 'off', summary: '連休', start: { date: day(-3) }, end: { date: day(3) }, transparency: 'transparent', ...mine },
    { id: 'party', summary: '食事会', description: '<b>19時集合</b><br>駅前', ...timed(8, '19:00', 8, '21:00'), ...mine, attendees: [{ email: ME }, { email: 'friend@example.com' }] },
    { id: 'gym', summary: 'ジム', ...timed(1, '10:00', 1, '11:00'), ...mine, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=5'] },
  ],
  work: [{ id: 'mtg', summary: '打ち合わせ', ...timed(7, '17:30', 7, '18:30'), ...mine }],
  holiday: [{ id: 'hol', summary: '祝日の例', start: { date: day(10) }, end: { date: day(11) }, transparency: 'transparent', ...mine }],
};
const HEADER = ['id', 'title', 'done', 'due', 'memo', 'created_at', 'done_at', 'group'];
let rows = [
  HEADER,
  ['t1', '牛乳を買う', 'FALSE', day(1), '低脂肪', '2027-01-01T00:00:00Z', '', '家'],
  [],
  ['', 'Claudeが足した行', '', '', '', '', ''],
  ['t3', '見積もりを送る', 'FALSE', '', '', '2027-01-01T00:00:00Z', '', '仕事'],
  ['t4', '資料をまとめる', 'FALSE', day(4), '', '2027-01-01T01:00:00Z', '', '仕事'],
  ['t2', '年賀状', 'TRUE', '', '', '2026-12-20T00:00:00Z', '2026-12-25T00:00:00Z'],
];
let groups = ['name', '仕事', '家'];
let groupTab = 1;
let sessionValid = true;
let nextId = 1;
const log = [];

// メモは本物のWorkerの処理を通し、その先のNotionだけを偽物にします。
const notion = fakeNotion();
notion.add('太字のあるメモ', [{ type: 'paragraph', paragraph: { rich_text: [{ text: { content: '大事なこと' }, annotations: { bold: true } }] } }, { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ text: { content: '箇条書き' } }] } }]);
notion.add('旅行の持ち物', ['充電器', '着替え 2日分', '', '# 駅で買うもの', '- お茶'].map(paragraph));
globalThis.fetch = notion.fetch;
const memoEnv = { NOTION_TOKEN: 'notion-token', NOTION_MEMO_SOURCE: SOURCE, SESSIONS: { get: async () => (sessionValid ? 'dev' : null) } };
let memoOffline = false;
let photoText = '設備点検のお知らせ\r\n日時: 1月18日 (月) 13時30分~16時ごろ\r\n場所: 3階 北側廊下および給湯室'; // 写真から読み取れたことにする文字
let documents = 0; // 読み取り用に作られて、まだ消えていないドキュメントの数

async function memoApi(request, url, content) {
  if (memoOffline) return [502, { error: 'notion_unavailable' }];
  const headers = { Authorization: `Session ${'0'.repeat(64)}`, 'Content-Type': request.headers['content-type'] ?? 'text/plain' };
  const response = await handle(new Request(url, { method: request.method, headers, body: content.length ? content : undefined }), memoEnv);
  if (response.headers.get('Content-Type')?.startsWith('image/')) return [200, Buffer.from(await response.arrayBuffer()), { 'Content-Type': 'image/jpeg' }];
  return [response.status, response.status === 204 ? null : await response.json()];
}

/** 繰り返し予定を1回ずつに分けます。個別に変更・削除した回（exceptions）も反映します。 */
function instances(event, withDeleted = false) {
  if (!event.recurrence) return [event];
  const rule = Object.fromEntries(event.recurrence[0].replace('RRULE:', '').split(';').map((p) => p.split('=')));
  const { start, end } = toRange(event);
  const first = toYmd(start);
  const until = rule.UNTIL?.replace(/^(\d{4})(\d\d)(\d\d).*/, '$1-$2-$3');
  return expandDates({ freq: rule.FREQ, byDay: rule.BYDAY?.split(','), until, count: Number(rule.COUNT) }, first).map((ymd) => {
    const id = `${event.id}_${ymd.replaceAll('-', '')}`;
    const shift = jstDate(ymd) - jstDate(first);
    const move = (date) => new Date(date.getTime() + shift);
    const times = event.start.date
      ? { start: { date: toYmd(move(start)) }, end: { date: toYmd(move(end)) } }
      : { start: { dateTime: move(start).toISOString() }, end: { dateTime: move(end).toISOString() } };
    const { recurrence, exceptions, ...rest } = event;
    if (recurrence.some((line) => line.startsWith('EXDATE') && line.includes(ymd.replaceAll('-', '')))) return null;
    return { ...rest, ...times, id, recurringEventId: event.id, originalStartTime: times.start, ...exceptions?.[id] };
  }).filter((e) => e && (withDeleted || e.status !== 'cancelled'));
}
const merge = (target, patch) => {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = { ...target[key], ...value };
      for (const k of Object.keys(target[key])) if (target[key][k] === null) delete target[key][k];
    } else target[key] = value;
  }
};

function calendarApi(method, url, body) {
  const [, calendarId, , eventId] = url.pathname.match(/calendars\/([^/]+)\/events(\/([^/]+))?(?:\/instances)?$/).map((s) => s && decodeURIComponent(s));
  const list = events[calendarId];
  if (method === 'POST') {
    const created = { id: `new${nextId++}`, ...mine, ...body };
    list.push(created);
    return [200, created];
  }
  if (!eventId) {
    const min = new Date(url.searchParams.get('timeMin'));
    const max = new Date(url.searchParams.get('timeMax'));
    const link = url.searchParams.get('privateExtendedProperty')?.split('=');
    if (link) return [200, { items: list.filter((e) => e.extendedProperties?.private?.[link[0]] === link[1]) }];
    const word = url.searchParams.get('q');
    if (word) return [200, { items: list.filter((e) => e.description?.includes(word)) }];
    return [200, { items: list.flatMap((e) => instances(e)).filter((e) => { const r = toRange(e); return r.start < max && r.end > min; }) }];
  }
  const master = list.find((e) => e.id === eventId);
  const instance = list.flatMap((e) => instances(e)).find((e) => e.id === eventId);
  if (master && url.pathname.endsWith('/instances')) return [200, { items: instances(master, true) }];
  if (!master && !instance) return [404, { error: { message: 'Not Found' } }];
  if (method === 'GET') return [200, master ?? instance];
  if (master) {
    if (method === 'DELETE') list.splice(list.indexOf(master), 1);
    else merge(master, body);
  } else {
    const parent = list.find((e) => e.id === instance.recurringEventId);
    parent.exceptions ??= {};
    const exception = (parent.exceptions[eventId] ??= { start: instance.start, end: instance.end });
    if (method === 'DELETE') exception.status = 'cancelled';
    else merge(exception, body);
  }
  return method === 'DELETE' ? [204] : [200, {}];
}

function sheetsApi(method, url, body) {
  const path = decodeURIComponent(url.pathname);
  if (path.endsWith('/values:batchUpdate')) {
    for (const { range, values } of body.data) { const [, column, line] = range.match(/([AH])(\d+)$/); rows[line - 1][column === 'A' ? 0 : 7] = values[0][0]; }
  } else if (path.endsWith(':batchUpdate')) {
    for (const { appendCells, deleteDimension, addSheet, updateCells } of body.requests) {
      if (appendCells) rows.push(appendCells.rows[0].values.map((v) => v.userEnteredValue.stringValue));
      if (addSheet) groupTab = addSheet.properties.sheetId;
      if (updateCells) {
        const { range, rows: cells } = updateCells;
        const texts = cells.map((row) => row.values[0].userEnteredValue.stringValue);
        if (range.sheetId === groupTab) groups = texts;
        else rows[range.startRowIndex][range.startColumnIndex] = texts[0];
      }
      if (deleteDimension) rows.splice(deleteDimension.range.startIndex, 1);
    }
  } else if (method === 'PUT') {
    rows[Number(path.match(/A(\d+):H/)[1]) - 1] = body.values[0];
  } else if (path.includes('/values/分類')) {
    return [200, { values: groups.map((name) => [name]) }];
  } else if (path.includes('/values/')) {
    return [200, { values: rows }];
  } else {
    return [200, { sheets: [{ properties: { sheetId: 0, title: 'ToDo' } }, { properties: { sheetId: groupTab, title: '分類' } }] }];
  }
  return [200, {}];
}

let failWrites = 0; // 続けて失敗させる書き込みの数

async function route(request, url, body, content) {
  const { pathname } = url;
  if (/^\/memos(\/|$)/.test(pathname)) return memoApi(request, url, content);
  if (pathname === '/__dev/claude') { // Claudeが予定を足し、シートでTo Doを完了にしたことにします。
    events[ME].push({ id: 'byClaude', summary: '牛乳を買う', description: 'csTodoId:t1', ...timed(2, '15:00', 2, '16:00'), ...mine });
    return [200, {}];
  }
  if (pathname === '/__dev/claude-done') { rows[1][2] = 'TRUE'; return [200, {}]; }
  if (pathname === '/__dev/memo-offline') { memoOffline = url.searchParams.get('on') === '1'; return [200, { memoOffline }]; }
  if (pathname === '/__dev/memos') return [200, [...notion.pages].map(([id, { page }]) => ({ id, title: page.properties.名前.title.map((t) => t.plain_text).join(''), trash: page.in_trash, lines: notion.lines(id) }))];
  if (pathname === '/__dev/memo-edit') { // Notion側で書き換えたことにします。
    const { id, text: line } = Object.fromEntries(url.searchParams);
    await fetch(`https://api.notion.com/v1/blocks/${notion.pages.get(id).blocks[0].id}`, { method: 'PATCH', headers: { Authorization: 'Bearer notion-token' }, body: JSON.stringify(paragraph(line)) });
    return [200, {}];
  }
  if (pathname === '/__dev/memo-photo') { // Notion側で写真を付けたメモを作ったことにします。
    const id = notion.add(url.searchParams.get('title'), [paragraph('前の行'), notion.addFile('a.jpg', new Blob([content], { type: 'image/jpeg' })), paragraph('後の行')]);
    return [200, { id, types: notion.pages.get(id).blocks.map((b) => b.type) }];
  }
  if (pathname === '/__dev/memo-blocks') return [200, notion.pages.get(url.searchParams.get('id')).blocks.map((b) => b.type)];
  if (pathname === '/__dev/photo-text') { photoText = url.searchParams.get('text'); return [200, {}]; }
  if (pathname === '/__dev/documents') return [200, { documents }];
  if (pathname === '/upload/files') { documents++; await new Promise((r) => { setTimeout(r, 400); }); return [200, { id: 'DOC' }]; }
  if (pathname === '/drive/files/DOC') { documents--; return [204]; }
  if (pathname === '/drive/files/DOC/export') return [200, Buffer.from(`\ufeff________________\r\n\r\n${photoText}`), { 'Content-Type': 'text/plain' }];
  if (pathname === '/auth/start') { sessionValid = true; return [302, null, { Location: '/#session=dev' }]; }
  if (pathname === '/token') return sessionValid ? [200, { access_token: 'dev', expires_in: 3600 }] : [401, { error: 'relogin' }];
  if (pathname === '/logout') return [204];
  if (pathname === '/__dev/fail') { failWrites = Number(url.searchParams.get('skip') ?? 0) + 1; return [200, {}]; }
  if (pathname === '/__dev/expire') { sessionValid = false; return [200, { sessionValid }]; }
  if (pathname === '/__dev/state') return [200, { events, rows, groups, log }];
  if (/^\/(calendar|drive|sheets)\//.test(pathname)) {
    if (!sessionValid) return [401, {}];
    if (request.method !== 'GET') log.push({ method: request.method, path: decodeURIComponent(pathname), query: url.search, body });
    if (request.method !== 'GET' && pathname.startsWith('/calendar/') && failWrites && --failWrites === 0) return [500, { error: { message: '失敗の練習' } }];
    if (pathname.startsWith('/drive/')) return [200, { files: [{ id: 'SHEET' }] }];
    if (pathname.startsWith('/sheets/')) return sheetsApi(request.method, url, body);
    return pathname.endsWith('calendarList') ? [200, { items: calendars }] : calendarApi(request.method, url, body);
  }
  return null;
}

const config = `export const WORKER_URL = ''; export const CALENDAR_API = '/calendar'; export const DRIVE_API = '/drive'; export const DRIVE_UPLOAD_API = '/upload'; export const SHEETS_API = '/sheets';`;

createServer(async (request, response) => {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const content = Buffer.concat(chunks);
  const isJson = request.headers['content-type']?.startsWith('application/json');
  const result = await route(request, url, isJson && content.length ? JSON.parse(content) : undefined, content);
  if (result) {
    const [status, body, headers = {}] = result;
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined);
    return;
  }
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  const headers = { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' };
  if (path === '/src/config.js') {
    response.writeHead(200, headers);
    response.end(config);
    return;
  }
  if (path === '/sw.js') {
    // 公開時のコミット番号の代わりに、サーバーの起動時刻を使います。
    response.writeHead(200, headers);
    response.end((await readFile(join(APP, 'sw.js'), 'utf8')).replace('__VERSION__', `dev-${STARTED}`));
    return;
  }
  try {
    const file = await readFile(join(APP, normalize(path)));
    response.writeHead(200, headers);
    response.end(file);
  } catch {
    response.writeHead(404);
    response.end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
