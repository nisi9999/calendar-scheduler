import { test, expect } from 'vitest';
import { groupByDay } from '../app/src/logic/agenda.js';

const timed = (id, s, e) => ({ id, start: { dateTime: `${s}:00+09:00` }, end: { dateTime: `${e}:00+09:00` } });
const show = (days) => days.map((d) => [d.ymd, d.events.map((e) => e.id)]);

test('日付をまたぐ予定は両方の日に出る', () => {
  const move = timed('m', '2027-01-04T19:30', '2027-01-05T00:30');
  expect(show(groupByDay([move], '2027-01-04', 3))).toEqual([['2027-01-04', ['m']], ['2027-01-05', ['m']], ['2027-01-06', []]]);
});
test('0時ちょうどに終わる予定は翌日に出さない', () => {
  expect(show(groupByDay([timed('x', '2027-01-04T22:00', '2027-01-05T00:00')], '2027-01-04', 2))).toEqual([['2027-01-04', ['x']], ['2027-01-05', []]]);
});
test('期間の前から続く終日予定は、最終日まで出る', () => {
  const holiday = { id: 'h', start: { date: '2026-12-26' }, end: { date: '2027-01-05' } };
  expect(show(groupByDay([holiday], '2027-01-04', 2))).toEqual([['2027-01-04', ['h']], ['2027-01-05', []]]);
});
test('長さ0の予定もその日に出る', () => {
  expect(show(groupByDay([timed('z', '2027-01-04T00:00', '2027-01-04T00:00')], '2027-01-04', 1))).toEqual([['2027-01-04', ['z']]]);
});
