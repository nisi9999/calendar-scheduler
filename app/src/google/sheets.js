// To Doを保存するGoogleスプレッドシートの読み書きです。
// Claude（Claude Duet）も同じファイルを読み書きするため、書く直前に必ず最新の行を確かめます。
import { DRIVE_API, SHEETS_API } from '../config.js';
import { googleJson, GoogleApiError } from './api.js';
import { mergeGroups } from '../logic/todoGroups.js';
import { HEADER, rowToTodo, todoToRow } from '../logic/todoRows.js';

const FILE_NAME = 'Calendar scheduler ToDo';
const TAB = 'ToDo';
const GROUP_TAB = '分類'; // 分類の名前を、表示する順に1行ずつ入れます。
const GROUP_COLUMN = HEADER.indexOf('group');
const SHEET_ID_KEY = 'cs.sheetId';

const sheetUrl = (id) => `${SHEETS_API}/spreadsheets/${id}`;
const textCells = (row) => ({ values: row.map((text) => ({ userEnteredValue: { stringValue: text } })) });

let pendingEnsure = null;
const tabIds = new Map(); // スプレッドシートid → タブの名前と番号の対応

/** To Do用のファイルのidを返します。無ければ作ります。 */
export function ensureTodoSheet() {
  const saved = localStorage.getItem(SHEET_ID_KEY);
  if (saved) return Promise.resolve(saved);
  // 同時に呼ばれてもファイルを二重に作らないよう、1つの処理を共有します。
  pendingEnsure ??= findOrCreate().finally(() => { pendingEnsure = null; });
  return pendingEnsure;
}

async function findOrCreate() {
  const query = new URLSearchParams({
    q: `name='${FILE_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`,
    orderBy: 'createdTime',
    fields: 'files(id)',
  });
  const { files } = await googleJson(`${DRIVE_API}/files?${query}`);
  const id = files[0]?.id ?? (await createFile());
  localStorage.setItem(SHEET_ID_KEY, id);
  return id;
}

async function createFile() {
  const { spreadsheetId } = await googleJson(`${SHEETS_API}/spreadsheets`, {
    method: 'POST',
    body: {
      properties: { title: FILE_NAME, locale: 'ja_JP', timeZone: 'Asia/Tokyo' },
      sheets: [{
        properties: { sheetId: 0, title: TAB, gridProperties: { frozenRowCount: 1 } },
        data: [{ rowData: [textCells(HEADER)] }],
      }],
    },
  });
  // 日付やTRUE/FALSEが自動で別の形式に変わらないよう、全体を「書式なしテキスト」にします。
  await googleJson(`${sheetUrl(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: {
      requests: [{
        repeatCell: {
          range: { sheetId: 0 },
          cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      }],
    },
  });
  return spreadsheetId;
}

/** 覚えていたファイルが削除されていた場合は、一度だけ探し直して（無ければ作って）やり直します。 */
async function withSheet(action) {
  const id = await ensureTodoSheet();
  try {
    return await action(id);
  } catch (error) {
    if (!(error instanceof GoogleApiError) || error.status !== 404) throw error;
    localStorage.removeItem(SHEET_ID_KEY);
    return action(await ensureTodoSheet());
  }
}

async function readValues(id) {
  const { values = [] } = await googleJson(`${sheetUrl(id)}/values/${TAB}!A1:H`);
  return values;
}

/** 全行を読みます。1行目は見出しなので、データは2行目からです。 */
async function readRows(id, values) {
  return (values ?? (await readValues(id))).slice(1).map((row, i) => rowToTodo(row, i + 2)).filter(Boolean);
}

export function readTodos() {
  return withSheet(async (id) => {
    const values = await readValues(id);
    const todos = await readRows(id, values);
    const seen = new Set();
    const fixed = [];
    // 分類ができる前に作ったファイルには、分類の列の見出しを足します。
    if (values.length && !values[0][GROUP_COLUMN]) fixed.push({ range: `${TAB}!H1`, values: [[HEADER[GROUP_COLUMN]]] });
    for (const todo of todos) {
      // idが空の行や、行のコピーでidが重複した行には、新しいidを付けます。
      if (todo.needsId || seen.has(todo.id)) {
        todo.id = crypto.randomUUID();
        delete todo.needsId;
        fixed.push({ range: `${TAB}!A${todo.rowNumber}`, values: [[todo.id]] });
      }
      seen.add(todo.id);
    }
    if (fixed.length) {
      await googleJson(`${sheetUrl(id)}/values:batchUpdate`, {
        method: 'POST',
        body: { valueInputOption: 'RAW', data: fixed },
      });
    }
    return todos;
  });
}

export function addTodo(todo) {
  return withSheet(async (id) => {
    const sheetId = await getTabId(id);
    await googleJson(`${sheetUrl(id)}:batchUpdate`, {
      method: 'POST',
      body: { requests: [{ appendCells: { sheetId, rows: [textCells(todoToRow(todo))], fields: 'userEnteredValue' } }] },
    });
  });
}

/** 最新の行に changes の項目だけを重ねて書き戻し、更新後のTo Doを返します。 */
export function updateTodo(todo, changes) {
  return withSheet(async (id) => {
    const updated = { ...(await findCurrent(id, todo)), ...changes };
    const range = `${TAB}!A${updated.rowNumber}:H${updated.rowNumber}`;
    await googleJson(`${sheetUrl(id)}/values/${range}?valueInputOption=RAW`, {
      method: 'PUT',
      body: { values: [todoToRow(updated)] },
    });
    return updated;
  });
}

export function deleteTodo(todo) {
  return withSheet(async (id) => {
    const sheetId = await getTabId(id);
    const { rowNumber } = await findCurrent(id, todo);
    await googleJson(`${sheetUrl(id)}:batchUpdate`, {
      method: 'POST',
      body: {
        requests: [{
          deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: rowNumber - 1, endIndex: rowNumber } },
        }],
      },
    });
  });
}

/** 行の位置はずれることがあるため、必ずidで今の行を探します。 */
async function findCurrent(id, todo) {
  const current = (await readRows(id)).find((row) => row.id === todo.id);
  if (!current) throw new Error('このTo Doはスプレッドシートに見つかりません。一覧を読み込み直してください');
  return current;
}

/** 分類の名前を、表示する順に返します。まだ分類のタブが無ければ空です。 */
export function readGroups() {
  return withSheet(readGroupNames);
}

async function readGroupNames(id) {
  if (!(await readTabs(id)).has(GROUP_TAB)) return [];
  const { values = [] } = await googleJson(`${sheetUrl(id)}/values/${encodeURIComponent(GROUP_TAB)}!A1:A`);
  return values.slice(1).map(([name]) => String(name ?? '').trim()).filter(Boolean);
}

/** 分類の並びと、名前が変わった分類のTo Doを、途中で止まって食い違わないよう1回で書き換えます。original は編集を始めたときの分類です。 */
export function saveGroups(original, { names, renames }) {
  return withSheet(async (id) => {
    const todoTab = await getTabId(id);
    const merged = mergeGroups(await readGroupNames(id), original, names);
    const requests = [];
    let groupTab = (await readTabs(id)).get(GROUP_TAB);
    if (groupTab === undefined) {
      groupTab = 1 + Math.floor(Math.random() * 1e9);
      requests.push({ addSheet: { properties: { sheetId: groupTab, title: GROUP_TAB, gridProperties: { frozenRowCount: 1 } } } });
    }
    const write = (range, texts) => requests.push({
      updateCells: { range, rows: texts.map((text) => textCells([text])), fields: 'userEnteredValue' },
    });
    // 行の範囲を決めずに書くと、減った分の古い名前も消えます。
    write({ sheetId: groupTab, startColumnIndex: 0, endColumnIndex: 1 }, ['name', ...merged]);
    for (const { group, rowNumber } of await readRows(id)) {
      if (!Object.hasOwn(renames, group)) continue;
      write({
        sheetId: todoTab, startRowIndex: rowNumber - 1, endRowIndex: rowNumber,
        startColumnIndex: GROUP_COLUMN, endColumnIndex: GROUP_COLUMN + 1,
      }, [renames[group]]);
    }
    await googleJson(`${sheetUrl(id)}:batchUpdate`, { method: 'POST', body: { requests } });
  });
}

/** タブの名前と番号の対応です。分類のタブは後から別の端末で作られることもあるので、見つかるまでは毎回確かめます。 */
async function readTabs(id) {
  if (!tabIds.get(id)?.has(GROUP_TAB)) {
    const { sheets } = await googleJson(`${sheetUrl(id)}?fields=sheets.properties`);
    tabIds.set(id, new Map(sheets.map(({ properties }) => [properties.title, properties.sheetId])));
  }
  return tabIds.get(id);
}

async function getTabId(id) {
  const tab = tabIds.get(id)?.get(TAB) ?? (await readTabs(id)).get(TAB);
  if (tab === undefined) throw new Error(`スプレッドシートに「${TAB}」タブが見つかりません`);
  return tab;
}
