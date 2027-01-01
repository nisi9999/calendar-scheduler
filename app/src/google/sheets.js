// To Doを保存するGoogleスプレッドシートの読み書きです。
// Claude（Claude Duet）も同じファイルを読み書きするため、書く直前に必ず最新の行を確かめます。
import { DRIVE_API, SHEETS_API } from '../config.js';
import { googleJson, GoogleApiError } from './api.js';
import { HEADER, rowToTodo, todoToRow } from '../logic/todoRows.js';

const FILE_NAME = 'Calendar scheduler ToDo';
const TAB = 'ToDo';
const SHEET_ID_KEY = 'cs.sheetId';

const sheetUrl = (id) => `${SHEETS_API}/spreadsheets/${id}`;
const textCells = (row) => ({ values: row.map((text) => ({ userEnteredValue: { stringValue: text } })) });

let pendingEnsure = null;
const tabIds = new Map(); // スプレッドシートid → タブの番号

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

/** 全行を読みます。1行目は見出しなので、データは2行目からです。 */
async function readRows(id) {
  const { values = [] } = await googleJson(`${sheetUrl(id)}/values/${TAB}!A1:G`);
  return values.slice(1).map((row, i) => rowToTodo(row, i + 2)).filter(Boolean);
}

export function readTodos() {
  return withSheet(async (id) => {
    const todos = await readRows(id);
    const seen = new Set();
    const fixed = [];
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
    const range = `${TAB}!A${updated.rowNumber}:G${updated.rowNumber}`;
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

async function getTabId(id) {
  if (!tabIds.has(id)) {
    const { sheets } = await googleJson(`${sheetUrl(id)}?fields=sheets.properties`);
    const tab = sheets.find((sheet) => sheet.properties.title === TAB);
    if (!tab) throw new Error(`スプレッドシートに「${TAB}」タブが見つかりません`);
    tabIds.set(id, tab.properties.sheetId);
  }
  return tabIds.get(id);
}
