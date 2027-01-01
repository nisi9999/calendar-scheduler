import { test, expect } from 'vitest';
import { formatDayHeader, formatTime, formatEventTime } from '../app/src/ui/format.js';

const timed = (s, e) => ({ start: { dateTime: `${s}:00+09:00` }, end: { dateTime: `${e}:00+09:00` } });

test('日付の見出し', () => {
  expect(formatDayHeader(new Date('2027-01-04T10:00:00Z'))).toBe('1/4(月)');
  expect(formatDayHeader(new Date('2027-01-04T15:00:00Z'))).toBe('1/5(火)');
});
test('時刻は24時間表記', () => {
  expect(formatTime(new Date('2027-01-04T10:00:00Z'))).toBe('19:00');
  expect(formatTime(new Date('2027-01-04T15:00:00Z'))).toBe('00:00');
});
test('予定の時間は、その日に見えている部分が分かるように書く', () => {
  expect(formatEventTime(timed('2027-01-08T17:00', '2027-01-08T18:00'), '2027-01-08')).toBe('17:00–18:00');
  const move = timed('2027-01-04T19:30', '2027-01-06T00:30');
  expect(formatEventTime(move, '2027-01-04')).toBe('19:30〜');
  expect(formatEventTime(move, '2027-01-05')).toBe('終日');
  expect(formatEventTime(move, '2027-01-06')).toBe('〜00:30');
  expect(formatEventTime({ start: { date: '2027-01-08' }, end: { date: '2027-01-09' } }, '2027-01-08')).toBe('終日');
});
test('ちょうど0時に終わる予定は 24:00 と書く', () => {
  expect(formatEventTime(timed('2027-01-08T22:00', '2027-01-09T00:00'), '2027-01-08')).toBe('22:00–24:00');
});
