// スプレッドシートの1行と、アプリ内で扱うTo Doデータを相互に変換します。
// Claudeが手で足した行も読めるよう、空欄や表記の揺れは受け入れます。

import { cleanGroup } from './todoGroups.js';

export const HEADER = ['id', 'title', 'done', 'due', 'memo', 'created_at', 'done_at', 'group'];

/** 行をTo Doに変換します。タイトルが空の行は To Do とみなさず null を返します。 */
export function rowToTodo(row, rowNumber) {
  const [id, title, done, due, memo, createdAt, doneAt, group] = HEADER.map((_, i) => String(row[i] ?? ''));
  if (!title.trim()) return null;
  const todo = {
    id: id.trim() || `row-${rowNumber}`,
    title,
    done: done.trim().toUpperCase() === 'TRUE',
    due: normalizeDue(due),
    memo,
    createdAt,
    doneAt: doneAt || null,
    group: cleanGroup(group),
    rowNumber,
  };
  // idが無い行は、あとで正式なidを書き戻すための印をつけておきます。
  if (!id.trim()) todo.needsId = true;
  return todo;
}

/** 「2027/1/5」のような書き方も「2027-01-05」にそろえます。日付として読めなければ期限なしです。 */
function normalizeDue(text) {
  const match = text.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : null;
}

export function todoToRow(todo) {
  return [
    todo.id,
    todo.title,
    todo.done ? 'TRUE' : 'FALSE',
    todo.due ?? '',
    todo.memo,
    todo.createdAt,
    todo.doneAt ?? '',
    todo.group ?? '',
  ];
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** 未完了（期限の近い順→期限なしは作成順）、完了済み（完了の新しい順）に並べた新しい配列を返します。 */
export function sortTodos(todos) {
  // 期限なしは一番後ろに来るよう、実在しない大きな日付として比べます。
  const dueKey = (todo) => todo.due ?? '9999-99-99';
  return [...todos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) return compare(b.doneAt ?? '', a.doneAt ?? '');
    return compare(dueKey(a), dueKey(b)) || compare(a.createdAt, b.createdAt);
  });
}

export function newTodo(title, { due = null, memo = '', group = '' } = {}, now = new Date()) {
  return { id: crypto.randomUUID(), title, done: false, due, memo, createdAt: now.toISOString(), doneAt: null, group };
}
