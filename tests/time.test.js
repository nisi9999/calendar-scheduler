import { test, expect } from 'vitest';
import { jstDate, toYmd, toHm, addDays } from '../app/src/logic/time.js';

test('日付と時刻の文字列から日本時間の時点を作る', () => {
  expect(jstDate('2027-01-05', '08:00').toISOString()).toBe('2027-01-04T23:00:00.000Z');
  expect(jstDate('2027-01-05').toISOString()).toBe('2027-01-04T15:00:00.000Z');
});
test('時点を日本時間の日付と時刻の文字列に戻す', () => {
  expect(toYmd(new Date('2027-01-04T15:00:00Z'))).toBe('2027-01-05');
  expect(toHm(new Date('2027-01-04T15:00:00Z'))).toBe('00:00');
});
test('日付の足し算は月・年をまたげる', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
});
