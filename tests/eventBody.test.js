import { test, expect } from 'vitest';
import { defaultValues, eventToValues, validateValues, valuesToBody, changedFields, candidateRanges, nextHourOn } from '../app/src/logic/eventBody.js';

const base = {
  title: 'ジム', allDay: false, startDate: '2027-01-05', startTime: '19:00', endDate: '2027-01-05', endTime: '20:00',
  location: '', memo: '', free: false, calendarId: 'me', repeat: { on: false },
};
const weekly = { on: true, freq: 'WEEKLY', byDay: ['TU', 'TH'], endType: 'until', until: '2027-01-14', count: 10 };

test('初期値は次のちょうどの時刻から1時間', () => {
  expect(defaultValues({}, new Date('2027-01-05T18:20:00+09:00'))).toMatchObject({ startDate: '2027-01-05', startTime: '19:00', endDate: '2027-01-05', endTime: '20:00' });
  expect(defaultValues({}, new Date('2027-01-05T23:20:00+09:00'))).toMatchObject({ startDate: '2027-01-06', startTime: '00:00', endTime: '01:00' });
});
test('空き時間から渡された日時が入る', () => {
  const v = defaultValues({ start: new Date('2027-01-08T08:00:00+09:00'), end: new Date('2027-01-08T08:30:00+09:00') });
  expect(v).toMatchObject({ startDate: '2027-01-08', startTime: '08:00', endTime: '08:30' });
});
test('時刻つきの予定をGoogleの形式にする', () => {
  expect(valuesToBody({ ...base, location: '駅前', memo: 'm' })).toEqual({
    summary: 'ジム', location: '駅前', description: 'm', transparency: 'opaque',
    start: { dateTime: '2027-01-05T19:00:00+09:00', timeZone: 'Asia/Tokyo' },
    end: { dateTime: '2027-01-05T20:00:00+09:00', timeZone: 'Asia/Tokyo' },
  });
});
test('終日の終了日は「最終日の翌日」にする', () => {
  const body = valuesToBody({ ...base, allDay: true, endDate: '2027-01-06', free: true });
  expect(body).toMatchObject({ start: { date: '2027-01-05' }, end: { date: '2027-01-07' }, transparency: 'transparent' });
});
test('繰り返しONならルールを付ける', () => {
  expect(valuesToBody({ ...base, repeat: weekly }).recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270114T145959Z']);
  expect(valuesToBody({ ...base, repeat: { on: true, freq: 'MONTHLY', byDay: ['TU'], endType: 'count', until: '2027-01-14', count: 6 } }).recurrence).toEqual(['RRULE:FREQ=MONTHLY;COUNT=6']);
});

test.each([
  ['問題なし', {}, null],
  ['タイトルなし', { title: ' ' }, 'タイトル'],
  ['終了が開始より前', { endTime: '18:00' }, '終了'],
  ['長さ0', { endTime: '19:00' }, '終了'],
  ['終日は同じ日でよい', { allDay: true }, null],
  ['日付が空', { startDate: '' }, '日付'],
  ['時刻が空', { startTime: '' }, '時刻'],
  ['繰り返しの曜日なし', { repeat: { ...weekly, byDay: [] } }, '曜日'],
  ['開始日が曜日に含まれない', { repeat: { ...weekly, byDay: ['WE'] } }, '開始日'],
  ['終わりが開始より前', { repeat: { ...weekly, until: '2027-01-04' } }, '終わり'],
  ['終わりが空', { repeat: { ...weekly, until: '' } }, '終わり'],
  ['回数が0', { repeat: { ...weekly, endType: 'count', count: 0 } }, '回数'],
  ['繰り返し問題なし', { repeat: weekly }, null],
])('入力チェック: %s', (_, over, expected) => {
  const error = validateValues({ ...base, ...over });
  if (expected) expect(error).toContain(expected); else expect(error).toBeNull();
});

const event = {
  id: 'e', calendarId: 'me', summary: 'ジム', description: '<b>太字</b>',
  start: { dateTime: '2027-01-05T19:00:00+09:00', timeZone: 'Asia/Tokyo' }, end: { dateTime: '2027-01-05T20:00:00+09:00' },
};
test('予定を画面の値に直す', () => {
  expect(eventToValues(event)).toMatchObject({ title: 'ジム', startDate: '2027-01-05', startTime: '19:00', endTime: '20:00', location: '', free: false, calendarId: 'me' });
  expect(eventToValues({ ...event, start: { date: '2027-01-05' }, end: { date: '2027-01-07' }, transparency: 'transparent' }))
    .toMatchObject({ allDay: true, startDate: '2027-01-05', endDate: '2027-01-06', free: true });
});
test('何も変えなければ送るものは無い', () => {
  expect(changedFields(event, eventToValues(event))).toEqual({});
});
test('変えた項目だけを送る', () => {
  expect(changedFields(event, { ...eventToValues(event), title: '泳ぐ' })).toEqual({ summary: '泳ぐ' });
  expect(Object.keys(changedFields(event, { ...eventToValues(event), endTime: '21:00' }))).toEqual(['start', 'end']);
  expect(changedFields(event, { ...eventToValues(event), free: true })).toEqual({ transparency: 'transparent' });
});

test('重なりを調べる範囲: 1回だけの予定', () => {
  const [r, ...rest] = candidateRanges(base);
  expect(rest).toEqual([]);
  expect(r.start.toISOString()).toBe('2027-01-05T10:00:00.000Z');
});
test('重なりを調べる範囲: 繰り返しは全部の回', () => {
  expect(candidateRanges({ ...base, repeat: weekly }).map((r) => r.start.toISOString().slice(0, 10))).toEqual(['2027-01-05', '2027-01-07', '2027-01-12', '2027-01-14']);
});

test('見ている日に予定を足すときは、その日の、次のちょうどの時刻から始める', () => {
  const at = (text) => new Date(`${text}+09:00`);
  expect(nextHourOn('2027-01-09', at('2027-01-05T14:20:00'))).toEqual(at('2027-01-09T15:00:00'));
  // 23時台は次の時刻が翌日になるため、その日の23時にします。
  expect(nextHourOn('2027-01-09', at('2027-01-05T23:20:00'))).toEqual(at('2027-01-09T23:00:00'));
  expect(nextHourOn('2027-01-09', at('2027-01-05T00:00:00'))).toEqual(at('2027-01-09T00:00:00'));
});
