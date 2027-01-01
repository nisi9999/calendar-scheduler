// To Doを予定に入れる処理と、完了の印を予定にも付ける処理です。
import { data, loadLinked, loadNoted, selfEmail, writableCalendars } from './data.js';
import { createEvent, updateEvent, findEventsByTodo } from './google/calendar.js';
import { canEdit } from './logic/editable.js';
import { defaultValues, eventToValues, valuesToBody } from './logic/eventBody.js';
import { linkTo, linkedTodoId, markDone, notedTodoId } from './logic/todoEvents.js';
import { toRange } from './logic/time.js';

const HOUR = 60 * 60 * 1000;

const findLinked = async (todo) => {
  const lists = await Promise.all(writableCalendars().map(({ id }) => findEventsByTodo(id, todo.id)));
  return lists.flat();
};

/**
 * To Doを start からの予定にします。既に予定になっていれば、増やさずにその予定を移します。
 * confirm には重なりを確かめる処理を渡します。やめた場合は何もせず false を返します。
 */
export async function scheduleTodo(todo, start, confirm) {
  const [event] = await findLinked(todo);
  if (event && !canEdit(event, selfEmail())) {
    throw new Error('このTo Doの予定には参加者がいるなどの理由で、アプリからは変更できません。Googleカレンダーで変更してください');
  }
  const isTimed = event && !event.start.date;
  const length = isTimed ? toRange(event).end - toRange(event).start : HOUR;
  const times = defaultValues({ start, end: new Date(start.getTime() + length) });
  const values = {
    ...times,
    title: todo.title,
    // 終日から移すときは「空き」扱いを引き継がず、時間をふさぐ予定にします。
    free: Boolean(isTimed && eventToValues(event).free),
  };
  if (!(await confirm(values, event ?? null, 'this'))) return false;

  const body = valuesToBody(values);
  if (event) await updateEvent(event.calendarId, event.id, { start: body.start, end: body.end, transparency: body.transparency });
  else await createEvent(writableCalendars()[0]?.id ?? 'primary', { ...body, ...linkTo(todo.id) });
  return true;
}

let queue = Promise.resolve();

/** To Doの完了・未完了を、結び付いた予定の名前に反映します。書き換えた予定があれば true です。 */
export function syncDone(todo, done) {
  // 続けて切り替えたときに順番が前後しないよう、1つずつ処理します。
  const result = queue.then(async () => {
    const targets = (await findLinked(todo))
      .filter((event) => canEdit(event, selfEmail()) && markDone(event.summary, done) !== (event.summary ?? ''));
    await Promise.all(targets.map((event) => updateEvent(event.calendarId, event.id, { summary: markDone(event.summary, done) })));
    return targets.length > 0;
  });
  queue = result.catch(() => {});
  return result;
}

/**
 * Claudeなど、アプリの外で変えられた分をそろえます。書き換えた予定があれば true です。
 * ・説明欄に印がある予定を、To Doと結び付けます。
 * ・To Doの完了・未完了と、予定の「【完了】」を合わせます。
 */
export async function reconcile() {
  if (!data.todos) return false;
  const [noted] = await Promise.all([loadNoted(), loadLinked()]);
  const todos = new Map(data.todos.map((todo) => [todo.id, todo]));
  const isMine = (event) => canEdit(event, selfEmail());

  const unlinked = noted.filter((event) => !linkedTodoId(event) && todos.has(notedTodoId(event)) && isMine(event));
  await Promise.all(unlinked.map((event) => updateEvent(event.calendarId, event.id, linkTo(notedTodoId(event)))));

  const marked = [
    ...data.linked.map((event) => [event, todos.get(linkedTodoId(event))]),
    ...unlinked.map((event) => [event, todos.get(notedTodoId(event))]),
  ];
  const changed = new Set(marked
    .filter(([event, todo]) => todo && isMine(event) && markDone(event.summary, todo.done) !== (event.summary ?? ''))
    .map(([, todo]) => todo));
  const results = await Promise.all([...changed].map((todo) => syncDone(todo, todo.done)));
  return unlinked.length > 0 || results.includes(true);
}
