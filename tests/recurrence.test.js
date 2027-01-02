import { test, expect } from 'vitest';
import { buildRRule, expandDates } from '../app/src/logic/recurrence.js';

test('毎日・10回', () => {
  expect(buildRRule({ freq: 'DAILY', count: 10 })).toBe('RRULE:FREQ=DAILY;COUNT=10');
});
test('毎週火木・3/31まで（その日の終わりまで含む）', () => {
  expect(buildRRule({ freq: 'WEEKLY', byDay: ['TU', 'TH'], until: '2027-03-31' }))
    .toBe('RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270331T145959Z');
});
test('毎月・6回', () => {
  expect(buildRRule({ freq: 'MONTHLY', count: 6 })).toBe('RRULE:FREQ=MONTHLY;COUNT=6');
});
test('終日予定の終わりの日は日付だけで表す', () => {
  expect(buildRRule({ freq: 'DAILY', until: '2027-01-31', allDay: true })).toBe('RRULE:FREQ=DAILY;UNTIL=20270131');
});
test('終わりの指定が無ければエラー', () => {
  expect(() => buildRRule({ freq: 'DAILY' })).toThrow('終わり');
});
test('ずっと続くことを明示したときだけ、終わりを付けない', () => {
  expect(buildRRule({ freq: 'DAILY', forever: true })).toBe('RRULE:FREQ=DAILY');
});

test('繰り返しの日付: 毎日・回数', () => {
  expect(expandDates({ freq: 'DAILY', count: 3 }, '2027-01-30')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01']);
});
test('繰り返しの日付: 毎月31日は、31日が無い月を飛ばす', () => {
  expect(expandDates({ freq: 'MONTHLY', count: 3 }, '2027-01-31')).toEqual(['2027-01-31', '2027-03-31', '2027-05-31']);
});
test('繰り返しの日付: 長すぎる場合は1年で打ち切る', () => {
  expect(expandDates({ freq: 'DAILY', until: '2040-01-01' }, '2027-01-01')).toHaveLength(366);
});
