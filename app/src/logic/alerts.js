// 予定の通知の選択肢と、Googleの通知設定との変換です。
// 知らせるのはこのアプリではなく、Googleカレンダーのアプリなどです。

const TIMED = [[0, '予定の時刻'], [5, '5分前'], [10, '10分前'], [15, '15分前'], [30, '30分前'], [60, '1時間前'], [120, '2時間前'], [1440, '1日前'], [2880, '2日前'], [10080, '1週間前']];
// 終日の予定は0:00から数えるため、「前日の9:00」は15時間前になります。当日の朝はGoogleでは指定できません。
const ALL_DAY = [[900, '前日の9:00'], [2340, '2日前の9:00'], [9540, '1週間前の9:00']];

const choicesFor = (allDay) => (allDay ? ALL_DAY : TIMED);
const labelOf = (minutes) => TIMED.find(([value]) => value === minutes)?.[1] ?? `${minutes}分前`;

/** 選択肢を [値, 表示名] で返します。defaults は、そのカレンダーの標準の通知です。 */
export function alertOptions({ allDay = false, defaults } = {}) {
  // 標準の通知の時刻は時間つきの予定だけのものなので、終日の予定には書き添えません。
  const detail = defaults && !allDay ? `（${defaults.map(({ minutes }) => labelOf(minutes)).join('、') || 'なし'}）` : '';
  return [['default', `標準${detail}`], ['none', 'なし'], ...choicesFor(allDay).map(([minutes, label]) => [String(minutes), label])];
}

/** 今の通知を選択肢の値にします。2つ以上の通知やメールなど、画面で表せないものは 'keep'（そのまま）です。 */
export function readAlert({ reminders, start }) {
  if (!reminders || reminders.useDefault) return 'default';
  const { overrides = [] } = reminders;
  if (!overrides.length) return 'none';
  const [{ method, minutes }] = overrides;
  const isKnown = overrides.length === 1 && method === 'popup' && choicesFor(Boolean(start.date)).some(([value]) => value === minutes);
  return isKnown ? String(minutes) : 'keep';
}

/** 選んだ通知をGoogleの形にします。'keep' なら何も送らないので undefined です。 */
export function toReminders(alert) {
  if (alert === 'keep') return undefined;
  // 標準に戻すときは、前に選んだ通知が残らないよう空にします。
  if (alert === 'default') return { useDefault: true, overrides: [] };
  return { useDefault: false, overrides: alert === 'none' ? [] : [{ method: 'popup', minutes: Number(alert) }] };
}

/** 2つの通知設定が同じかどうかです。並び順の違いは無視します。 */
export function sameReminders(a, b) {
  const key = (reminders) => (!reminders || reminders.useDefault ? 'default' : (reminders.overrides ?? []).map(({ method, minutes }) => `${method}${minutes}`).sort().join());
  return key(a) === key(b);
}
