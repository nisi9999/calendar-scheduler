// メモの読み書きです。保存先は本人のNotionで、ログイン用サーバーを通して読み書きします。
// まだNotionに届いていない内容は端末にも残し、圏外やアプリの終了で消えないようにします。
import { callWorker, expireSession, hasSession, ReloginRequired } from './auth.js';

const LIST_KEY = 'cs.memos';
const DRAFTS_KEY = 'cs.memoDrafts';
const MESSAGES = {
  not_configured: 'Notionの準備がまだ終わっていません',
  notion_access: 'Notionにつながりません。Notion側の連携が切れていないか確かめてください',
  not_found: 'このメモはNotionで削除されています',
  too_long: 'メモが長すぎて保存できません（10万文字・1000行まで）。分けてください',
};

export class MemoError extends Error {
  constructor(body) {
    super(MESSAGES[body?.error] ?? 'Notionに保存・読み込みできませんでした。少し待ってからお試しください');
    this.name = 'MemoError';
    this.code = body?.error;
    this.body = body ?? {};
  }
}

// メモは { key, id, title, text, base, editable, url, editedAt } の形で持ちます。
// base は最後にNotionと同じだった内容で、まだNotionに無いメモでは null です。
const records = new Map(readStored(DRAFTS_KEY).map((memo) => [memo.key, memo]));
let list = readStored(LIST_KEY);
const saving = new Map(); // key → 保存中のPromise

function readStored(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const isBlank = ({ id, title, text }) => !id && !title.trim() && !text.trim();
export const isUnsaved = (memo) => !isBlank(memo) && (memo.title !== memo.base?.title || memo.text !== memo.base?.text);
const unsaved = () => [...records.values()].filter(isUnsaved);
export const unsavedCount = () => unsaved().length;

const saveDrafts = () => localStorage.setItem(DRAFTS_KEY, JSON.stringify(unsaved()));
const findRecord = (id) => [...records.values()].find((memo) => memo.id === id);

async function request(method, path, body) {
  if (!hasSession()) throw new ReloginRequired();
  const response = await callWorker(path, { method, body });
  if (response.status === 401) {
    expireSession();
    throw new ReloginRequired();
  }
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new MemoError(result);
  return result;
}

/** 画面に出す一覧です。まだNotionに届いていないメモを先頭にします。 */
export function listMemos() {
  const listed = new Set(list.map((item) => item.id));
  const fresh = unsaved().filter((memo) => !listed.has(memo.id)).reverse();
  return [
    ...fresh.map(({ key, id, title, text }) => ({ key, id, title, text, unsaved: true })),
    ...list.map((item) => {
      const memo = findRecord(item.id);
      return { ...item, title: memo?.title ?? item.title, unsaved: Boolean(memo && isUnsaved(memo)) };
    }),
  ];
}

/** 一覧を読み込みます。開いたことのあるメモが新しくなっていれば、その中身も読み直します。 */
export async function loadMemos() {
  const { memos } = await request('GET', '/memos');
  setList(memos);
  const stale = memos.map((item) => [findRecord(item.id), item]).filter(([memo, item]) => memo && !isUnsaved(memo) && memo.editedAt !== item.editedAt);
  await Promise.all(stale.map(([memo]) => reread(memo)));
}

function setList(items) {
  list = items;
  localStorage.setItem(LIST_KEY, JSON.stringify(list));
}

function putInList({ id, title, editedAt, url }) {
  setList([{ id, title, editedAt, url }, ...list.filter((item) => item.id !== id)]);
}

/** Notionの内容を読んで入れ替えます。読んでいる間に書き始めていたら、書いた方を残します。 */
async function reread(memo) {
  const latest = await request('GET', `/memos/${memo.id}`);
  if (!isUnsaved(memo)) adopt(memo, latest);
}

function adopt(memo, { title, text, editable, url, editedAt }) {
  Object.assign(memo, { title, text, editable, url, editedAt, base: { title, text } });
}

/** メモを開きます。書きかけの控えがあれば、それを返します。 */
export async function openMemo(id) {
  const known = findRecord(id);
  if (known) return known;
  const latest = await request('GET', `/memos/${id}`);
  const memo = findRecord(id) ?? { key: id, id };
  if (!records.has(memo.key)) {
    adopt(memo, latest);
    records.set(memo.key, memo);
  }
  return memo;
}

export const memoByKey = (key) => records.get(key) ?? null;

export function createMemo({ title = '', text = '' } = {}) {
  const memo = { key: `new-${crypto.randomUUID()}`, id: null, title, text, base: null, editable: true, url: null, editedAt: null };
  records.set(memo.key, memo);
  return memo;
}

/** 書いた内容を受け取り、すぐ端末に控えます。Notionへ送るのは saveMemo です。 */
export function editMemo(memo, changes) {
  Object.assign(memo, changes);
  saveDrafts();
}

/**
 * Notionへ送ります。同じメモを同時に送らないよう、保存中ならその続きに加わります。
 * Notion側でも書き換えられていて両方残した場合は 'conflict' を返します。
 */
export function saveMemo(memo) {
  if (!saving.has(memo.key)) {
    saving.set(memo.key, sendAll(memo).finally(() => { saving.delete(memo.key); saveDrafts(); }));
  }
  return saving.get(memo.key);
}

async function sendAll(memo) {
  let result;
  // 送っている間に書き足された分がなくなるまで続けます。
  while (isUnsaved(memo) && records.has(memo.key)) result = (await send(memo)) ?? result;
  return result;
}

async function send(memo) {
  const { title, text } = memo;
  try {
    const saved = memo.id
      ? await request('PUT', `/memos/${memo.id}`, { title, text, base: memo.base })
      : await request('POST', '/memos', { title, text });
    Object.assign(memo, { id: saved.id, url: saved.url, editedAt: saved.editedAt, base: { title, text } });
    putInList({ ...saved, title });
    return undefined;
  } catch (error) {
    if (error.code === 'conflict') return keepBoth(memo);
    if (error.code === 'not_found') {
      // Notionで消されていたら、書いた内容を新しいメモとして送り直します。
      setList(list.filter((item) => item.id !== memo.id));
      Object.assign(memo, { id: null, base: null });
      return undefined;
    }
    if (error.code === 'partial' && error.body.text !== undefined) {
      // 途中までは書けているので、次はその続きから送ります。
      Object.assign(memo, { id: error.body.id, base: { title: memo.base?.title ?? title, text: error.body.text } });
    }
    throw error;
  }
}

/** 手元の内容を別のメモに分け、元のメモはNotionの内容に戻します。 */
async function keepBoth(memo) {
  const latest = await request('GET', `/memos/${memo.id}`);
  const copy = createMemo({ title: `${memo.title}（手元の控え）`, text: memo.text });
  adopt(memo, latest);
  saveDrafts();
  await saveMemo(copy);
  return 'conflict';
}

/** 送れていないメモをまとめて送ります。1つ失敗しても、残りは送ります。 */
export async function saveUnsaved() {
  const results = await Promise.allSettled(unsaved().map(saveMemo));
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
}

/** メモを消します。Notionではゴミ箱に移るだけです。 */
export async function removeMemo(memo) {
  // 保存の途中なら終わるのを待ちます。失敗していても、消すことに変わりはありません。
  await saving.get(memo.key)?.catch(() => {});
  if (memo.id) {
    await request('DELETE', `/memos/${memo.id}`).catch((error) => { if (error.code !== 'not_found') throw error; });
    setList(list.filter((item) => item.id !== memo.id));
  }
  records.delete(memo.key);
  saveDrafts();
}

export function clearMemos() {
  records.clear();
  list = [];
  localStorage.removeItem(LIST_KEY);
  localStorage.removeItem(DRAFTS_KEY);
}
