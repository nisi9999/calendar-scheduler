// 予定タブです。今日から2週間の予定を日ごとに並べます。
import { h } from './dom.js';
import { formatDayHeader, formatEventTime, formatTime } from './format.js';
import { openEventForm } from './eventForm.js';
import { notifySaved, removeEvent } from './eventSave.js';
import { errorContent } from './notice.js';
import { data, selfEmail, AGENDA_DAYS } from '../data.js';
import { groupByDay } from '../logic/agenda.js';
import { findOverlaps } from '../logic/overlap.js';
import { canEdit } from '../logic/editable.js';
import { jstDate, toYmd, toRange, addDays } from '../logic/time.js';

export function mountEventsView(container) {
  const list = h('div');
  container.append(list,
    h('button', { type: 'button', class: 'add primary', onclick: () => openEventForm() }, '＋ 予定を入れる'));
  return { update: () => list.replaceChildren(...renderDays()) };
}

function renderDays() {
  if (!data.events) return [h('p', { class: 'empty' }, '予定を読み込んでいます…')];
  const today = toYmd(new Date());
  const overlaps = findOverlaps(data.events);
  return groupByDay(data.events, today, AGENDA_DAYS)
    // 予定のない日は省きますが、今日だけは「予定なし」と分かるように残します。
    .filter(({ ymd, events }) => events.length || ymd === today)
    .map(({ ymd, events }) => h('section', { class: 'day' },
      h('h2', {}, formatDayHeader(jstDate(ymd)), ymd === today && h('span', { class: 'today' }, '今日')),
      events.length
        ? h('ul', { class: 'rows' }, events.map((event) => h('li', {}, renderEvent(event, ymd, overlaps.has(event.id)))))
        : h('p', { class: 'empty' }, '予定なし')));
}

function renderEvent(event, ymd, isOverlapping) {
  const isMain = event.calendarId === selfEmail();
  const sub = [event.location, !isMain && event.calendarName].filter(Boolean).join('・');
  return h('button', { type: 'button', class: 'event', onclick: () => openEvent(event) },
    h('span', { class: 'time' }, formatEventTime(event, ymd)),
    h('span', { class: 'what' },
      h('span', { class: 'name' }, event.summary || '（タイトルなし）'),
      isOverlapping && h('span', { class: 'overlap' }, '⚠ 重なり'),
      sub && h('span', { class: 'sub' }, sub)));
}

/** 予定を押したときの画面です。まず中身を見せ、変更できる予定なら「編集」と「削除」を出します。 */
export function openEvent(event) {
  const editable = canEdit(event, selfEmail());
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const edit = h('button', { type: 'button', class: 'primary', onclick: () => { dialog.close(); openEventForm({ event }); } }, '編集');
  const remove = h('button', { type: 'button', class: 'danger', onclick: async () => {
    errorBox.hidden = true;
    edit.disabled = remove.disabled = true;
    try {
      if (!(await removeEvent(event))) return;
      dialog.close();
      notifySaved();
    } catch (error) {
      errorBox.replaceChildren(...errorContent(error));
      errorBox.hidden = false;
    } finally {
      edit.disabled = remove.disabled = false;
    }
  } }, '予定を削除');
  const calendarName = event.calendarId === selfEmail() ? 'メイン' : event.calendarName;
  const dialog = h('dialog', { class: 'sheet event-detail', onclose: () => dialog.remove() },
    h('h2', {}, event.summary || '（タイトルなし）'),
    h('p', {}, formatPeriod(event)),
    event.recurringEventId && h('p', { class: 'sub' }, '↻ 繰り返しの予定'),
    event.location && h('p', {}, event.location),
    event.description && h('p', { class: 'memo' }, plainText(event.description)),
    h('p', { class: 'sub' }, editable ? calendarName : `${calendarName}・この予定はアプリでは見るだけです`),
    errorBox,
    h('div', { class: 'buttons' },
      editable ? [edit, remove] : event.htmlLink?.startsWith('https://')
        && h('a', { class: 'button primary', href: event.htmlLink, target: '_blank', rel: 'noopener' }, 'Googleカレンダーで開く'),
      h('button', { type: 'button', onclick: () => dialog.close() }, '閉じる')));
  document.body.append(dialog);
  dialog.showModal();
}

function formatPeriod(event) {
  const { start, end } = toRange(event);
  if (event.start.date) {
    const last = addDays(event.end.date, -1);
    const first = formatDayHeader(start);
    return last === event.start.date ? `${first} 終日` : `${first}〜${formatDayHeader(jstDate(last))} 終日`;
  }
  const sameDay = toYmd(start) === toYmd(end);
  return `${formatDayHeader(start)} ${formatTime(start)}〜${sameDay ? '' : `${formatDayHeader(end)} `}${formatTime(end)}`;
}

/** 説明文に含まれるHTMLの書式を取り除き、文字だけにします。 */
function plainText(html) {
  const withBreaks = html.replace(/<br\s*\/?>|<\/p>/gi, '\n');
  return new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent;
}
