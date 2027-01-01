// To Doと予定を結び付けるための計算です。
// 予定の側に、画面には出ない項目としてTo Doのidを持たせます。
import { toRange } from './time.js';

export const TODO_KEY = 'csTodoId';
const DONE_MARK = '【完了】';

// Googleの検索は値まで一致させる必要があるため、まとめて探すための共通の印も付けます。
export const LINKED_KEY = 'csLinked';

export const linkTo = (todoId) => ({ extendedProperties: { private: { [TODO_KEY]: todoId, [LINKED_KEY]: '1' } } });
export const linkedTodoId = (event) => event.extendedProperties?.private?.[TODO_KEY];

/** Claudeは画面に出ない項目を書けないため、代わりに説明欄へ書いた「csTodoId:<id>」を読み取ります。 */
export const notedTodoId = (event) => event.description?.match(new RegExp(`${TODO_KEY}\\s*[:：]\\s*([\\w-]+)`))?.[1];

/** To Doのidから予定を引ける表を作ります。1つのTo Doに複数あれば、いちばん早い予定を選びます。 */
export function eventsByTodo(events) {
  const map = new Map();
  for (const event of events ?? []) {
    const id = linkedTodoId(event);
    if (id && !(map.has(id) && toRange(map.get(id)).start <= toRange(event).start)) map.set(id, event);
  }
  return map;
}

/** 予定の名前の頭に「【完了】」を付けます。done が false なら外します。 */
export function markDone(summary = '', done) {
  const name = summary.startsWith(DONE_MARK) ? summary.slice(DONE_MARK.length) : summary;
  return done ? DONE_MARK + name : name;
}
