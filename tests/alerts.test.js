import { test, expect } from 'vitest';
import { alertOptions, readAlert, toReminders } from '../app/src/logic/alerts.js';
import { changedFields, defaultValues, eventToValues, valuesToBody } from '../app/src/logic/eventBody.js';
import { differsFromSeries, splitSeries } from '../app/src/logic/series.js';

const at = (ymd, hm) => ({ dateTime: `${ymd}T${hm}:00+09:00`, timeZone: 'Asia/Tokyo' });
const event = (reminders) => ({ id: 'a', summary: 'ジム', start: at('2027-01-05', '10:00'), end: at('2027-01-05', '11:00'), ...(reminders && { reminders }) });
const popup = (...minutes) => ({ useDefault: false, overrides: minutes.map((m) => ({ method: 'popup', minutes: m })) });

test('Googleの通知を、画面の選択肢に直す', () => {
  expect(readAlert(event())).toBe('default');
  expect(readAlert(event({ useDefault: true }))).toBe('default');
  expect(readAlert(event({ useDefault: false }))).toBe('none');
  expect(readAlert(event(popup(10)))).toBe('10');
});
test('画面で表せない通知は、今の設定のまま残す', () => {
  for (const reminders of [popup(7), popup(10, 60), { useDefault: false, overrides: [{ method: 'email', minutes: 10 }] }]) expect(readAlert(event(reminders))).toBe('keep');
});
test('終日の予定では、前の日などの朝9時に知らせる', () => {
  const allDay = { ...event(popup(900)), start: { date: '2027-01-05' }, end: { date: '2027-01-06' } };
  expect(readAlert(allDay)).toBe('900');
  expect(alertOptions({ allDay: true }).map(([value]) => value)).toEqual(['default', 'none', '900', '2340', '9540']);
});
test('選択肢には、カレンダーの標準の通知を書き添える', () => {
  expect(alertOptions({ defaults: [{ method: 'popup', minutes: 30 }] })[0]).toEqual(['default', '標準（30分前）']);
  expect(alertOptions({ defaults: [] })[0]).toEqual(['default', '標準（なし）']);
  expect(alertOptions({})[0]).toEqual(['default', '標準']);
  expect(alertOptions({ defaults: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 7 }] })[0][1]).toBe('標準（1日前、7分前）');
});
test('選んだ通知をGoogleの形にする', () => {
  expect(toReminders('none')).toEqual({ useDefault: false, overrides: [] });
  expect(toReminders('0')).toEqual(popup(0));
  expect(toReminders('keep')).toBeUndefined();
});
test('新しい予定は、標準のままなら通知を送らず、選べばその内容を送る', () => {
  const values = { ...defaultValues(), title: 'ジム' };
  expect(valuesToBody(values).reminders).toBeUndefined();
  expect(valuesToBody({ ...values, alert: '10' }).reminders).toEqual(popup(10));
});
test('変更では、通知を変えたときだけ送る。標準に戻すときは前の設定を消す', () => {
  const before = event(popup(10));
  expect(changedFields(before, { ...eventToValues(before), title: '泳ぐ' })).toEqual({ summary: '泳ぐ' });
  expect(changedFields(before, { ...eventToValues(before), alert: 'none' })).toEqual({ reminders: { useDefault: false, overrides: [] } });
  expect(changedFields(before, { ...eventToValues(before), alert: 'default' })).toEqual({ reminders: { useDefault: true, overrides: [] } });
  const odd = event(popup(7));
  expect(changedFields(odd, eventToValues(odd))).toEqual({});
});
test('「今後の予定も保存」で分けても、通知が引き継がれる・変わる', () => {
  const master = { ...event(popup(10)), recurrence: ['RRULE:FREQ=WEEKLY'] };
  const instance = { ...event(popup(10)), originalStartTime: at('2027-01-12', '10:00'), start: at('2027-01-12', '10:00'), end: at('2027-01-12', '11:00') };
  const next = (patch) => splitSeries({ master, instance, instances: [], patch }).next.reminders;
  expect(next({ summary: '泳ぐ' })).toEqual(popup(10));
  expect(next({ reminders: popup(5) })).toEqual(popup(5));
  expect(next({ reminders: { useDefault: true, overrides: [] } })).toEqual({ useDefault: true });
  expect(differsFromSeries(instance, master)).toBe(false);
  expect(differsFromSeries({ ...instance, reminders: popup(5) }, master)).toBe(true);
});
