// メモの読み書きです。保存先は本人のNotionで、ログイン用サーバーを通して読み書きします。
// まだNotionに届いていない内容は端末にも残し、圏外やアプリの終了で消えないようにします。
import { callWorker, expireSession, hasSession, ReloginRequired } from './auth.js';
import { clearPhotos, deletePhoto, getPhoto, putPhoto } from './photoStore.js';

const LIST_KEY = 'cs.memos';
const DRAFTS_KEY = 'cs.memoDrafts';
const MAX_BLOBS = 30; // 読んだ写真を、アプリを開いている間だけ手元に持っておく枚数です。
const MESSAGES = {
  not_configured: 'Notionの準備がまだ終わっていません',
  notion_access: 'Notionにつながりません。Notion側の連携が切れていないか確かめてください',
  not_found: 'このメモはNotionで削除されています',
  too_long: 'メモが長すぎて保存できません（10万文字・1000行まで）。分けてください',
  photo_too_large: '写真が大きすぎて保存できません',
  photo_lost: '端末に控えていた写真が見つからず、送れませんでした。もう一度付けてください',
};

export class MemoError extends Error {
  constructor(body) {
    super(MESSAGES[body?.error] ?? 'Notionに保存・読み込みできませんでした。少し待ってからお試しください');
    this.name = 'MemoError';
    this.code = body?.error;
    this.body = body ?? {};
  }
}

// メモは { key, id, title, text, photos, base, editable, url, editedAt } の形で持ちます。
// base は最後にNotionと同じだった内容で、まだNotionに無いメモでは null です。
// photos は { key, id } の並びです。まだ送っていない写真は id が null で、中身は photoStore.js が控えています。
const records = new Map(readStored(DRAFTS_KEY).map((memo) => [memo.key, { photos: [], ...memo }]));
let list = readStored(LIST_KEY);
const saving = new Map(); // key → 保存中のPromise
const blobs = new Map(); // 写真のkey → 中身

function readStored(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const waitingPhoto = (memo) => memo.photos.find((photo) => !photo.id);
const isBlank = ({ id, title, text, photos }) => !id && !title.trim() && !text.trim() && !photos.length;
const isTextUnsaved = (memo) => memo.title !== memo.base?.title || memo.text !== memo.base?.text;
export const isUnsaved = (memo) => !isBlank(memo) && (isTextUnsaved(memo) || Boolean(waitingPhoto(memo)));
const unsaved = () => [...records.values()].filter(isUnsaved);
export const unsavedCount = () => unsaved().length;

const saveDrafts = () => localStorage.setItem(DRAFTS_KEY, JSON.stringify(unsaved()));
const findRecord = (id) => [...records.values()].find((memo) => memo.id === id);

async function request(method, path, body) {
  const response = await requestRaw(method, path, body);
  return response.status === 204 ? null : response.json();
}

async function requestRaw(method, path, body) {
  if (!hasSession()) throw new ReloginRequired();
  const response = await callWorker(path, { method, body });
  if (response.status === 401) {
    expireSession();
    throw new ReloginRequired();
  }
  if (!response.ok) throw new MemoError(await response.json().catch(() => null));
  return response;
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

function adopt(memo, { title, text, photos = [], editable, url, editedAt }) {
  const known = memo.photos ?? [];
  Object.assign(memo, {
    title, text, editable, url, editedAt, base: { title, text },
    // まだ送っていない写真は残します。
    photos: [...photos.map(({ id }) => known.find((photo) => photo.id === id) ?? { key: id, id }), ...known.filter((photo) => !photo.id)],
  });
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
  const memo = { key: `new-${crypto.randomUUID()}`, id: null, title, text, photos: [], base: null, editable: true, url: null, editedAt: null };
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
  while (isUnsaved(memo) && records.has(memo.key)) result = (await (isTextUnsaved(memo) ? send(memo) : sendPhoto(memo))) ?? result;
  return result;
}

async function send(memo) {
  const { title, text } = memo;
  try {
    const saved = memo.id
      ? await request('PUT', `/memos/${memo.id}`, { title, text, base: memo.base })
      : await request('POST', '/memos', { title, text });
    // 変更が多くて一度に書ききれなかったときは、今のNotionの内容が text で届くので、その続きから送ります。
    Object.assign(memo, { id: saved.id, url: saved.url, editedAt: saved.editedAt, base: { title, text: saved.text ?? text } });
    putInList({ ...saved, title });
    return undefined;
  } catch (error) {
    if (error.code === 'conflict') return keepBoth(memo);
    if (error.code === 'not_found') {
      startOver(memo);
      return undefined;
    }
    if (error.code === 'partial' && error.body.text !== undefined) {
      // 途中までは書けているので、次はその続きから送ります。
      Object.assign(memo, { id: error.body.id, base: { title: memo.base?.title ?? title, text: error.body.text } });
    }
    throw error;
  }
}

/** Notionで消されていたら、手元の内容を新しいメモとして送り直せるようにします。送り終えていた写真はNotionのゴミ箱にあります。 */
function startOver(memo) {
  setList(list.filter((item) => item.id !== memo.id));
  Object.assign(memo, { id: null, base: null, photos: memo.photos.filter((photo) => !photo.id) });
}

/** まだ送っていない写真を1枚送ります。 */
async function sendPhoto(memo) {
  const photo = waitingPhoto(memo);
  const blob = await photoBlob(memo, photo);
  try {
    const saved = await request('POST', `/memos/${memo.id}/photos?name=${photo.key}`, blob);
    photo.id = saved.photo.id;
    memo.editedAt = saved.editedAt;
    putInList({ ...saved, title: memo.title });
  } catch (error) {
    if (error.code !== 'not_found') throw error;
    startOver(memo);
    return;
  }
  saveDrafts();
  await deletePhoto(photo.key).catch(() => {}); // 控えが残っても、もう送られることはありません。
}

/** 写真を付けます。先に端末へ控えてから、メモに加えます。Notionへ送るのは saveMemo です。 */
export async function addPhoto(memo, blob) {
  const key = `photo-${crypto.randomUUID()}`;
  await putPhoto(key, blob);
  remember(key, blob);
  memo.photos = [...memo.photos, { key, id: null }];
  saveDrafts();
}

/** 写真の中身を返します。 */
export async function photoBlob(memo, photo) {
  if (blobs.has(photo.key)) return blobs.get(photo.key);
  const blob = photo.id ? await (await requestRaw('GET', `/memos/${memo.id}/photos/${photo.id}`)).blob() : await getPhoto(photo.key);
  if (!blob) {
    dropPhoto(memo, photo);
    throw new MemoError({ error: 'photo_lost' });
  }
  remember(photo.key, blob);
  return blob;
}

function remember(key, blob) {
  blobs.set(key, blob);
  if (blobs.size > MAX_BLOBS) blobs.delete(blobs.keys().next().value);
}

function dropPhoto(memo, photo) {
  memo.photos = memo.photos.filter((item) => item !== photo);
  blobs.delete(photo.key);
  saveDrafts();
}

/** 写真を消します。まだ送っていなければ端末の控えだけを、送ってあればNotionの写真も消します。 */
export async function removePhoto(memo, photo) {
  // 送っている途中なら、終わってから消します。
  await saving.get(memo.key)?.catch(() => {});
  if (photo.id) await request('DELETE', `/memos/${memo.id}/photos/${photo.id}`).catch((error) => { if (error.code !== 'not_found') throw error; });
  else await deletePhoto(photo.key);
  dropPhoto(memo, photo);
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
  await Promise.all(memo.photos.filter((photo) => !photo.id).map((photo) => deletePhoto(photo.key).catch(() => {})));
}

export function clearMemos() {
  records.clear();
  blobs.clear();
  clearPhotos().catch(() => {});
  list = [];
  localStorage.removeItem(LIST_KEY);
  localStorage.removeItem(DRAFTS_KEY);
}
