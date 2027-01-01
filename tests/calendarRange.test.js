import { test, expect } from 'vitest';
import { rangeOf, stepDate, covers } from '../app/src/logic/calendarRange.js';

const today = '2027-01-06'; // 水曜日

test('日は1日、週は今日を先頭にした7日ごと', () => {
  expect(rangeOf('day', '2027-01-09', today)).toEqual({ from: '2027-01-09', days: 1 });
  expect(rangeOf('week', '2027-01-12', today)).toEqual({ from: '2027-01-06', days: 7 });
  expect(rangeOf('week', '2027-01-13', today)).toEqual({ from: '2027-01-13', days: 7 });
  expect(rangeOf('week', '2027-01-05', today)).toEqual({ from: '2026-12-30', days: 7 });
});
test('月は、その月をすべて含む月曜始まりの週', () => {
  expect(rangeOf('month', '2027-01-20', today)).toEqual({ from: '2026-12-28', days: 35 });
  expect(rangeOf('month', '2027-02-10', today)).toEqual({ from: '2027-02-01', days: 28 });
  expect(rangeOf('month', '2027-08-31', today)).toEqual({ from: '2027-07-26', days: 42 });
});
test.each([
  ['day', '2027-01-31', 1, '2027-02-01'], ['week', '2027-01-06', -1, '2026-12-30'],
  ['month', '2027-01-31', 1, '2027-02-01'], ['month', '2027-01-31', -1, '2026-12-01'], ['month', '2026-12-01', 1, '2027-01-06'],
])('%s の %s から %i つ動くと %s（今月に戻ったら今日）', (mode, date, direction, expected) => {
  expect(stepDate(mode, date, direction, today)).toBe(expected);
});
test('読み込んだ期間に収まっているかを判断する', () => {
  expect(covers('2027-01-06', 14, { from: '2027-01-13', days: 7 })).toBe(true);
  expect(covers('2027-01-06', 14, { from: '2027-01-14', days: 7 })).toBe(false);
  expect(covers('2027-01-06', 14, { from: '2027-01-05', days: 1 })).toBe(false);
});
