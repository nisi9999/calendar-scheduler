import { test, expect } from 'vitest';
import { toRange } from '../app/src/logic/time.js';
import { isBusy } from '../app/src/logic/busy.js';

test('空き扱いの終日予定は埋まりではない', () => {
  expect(isBusy({ start: { date: '2026-12-26' }, end: { date: '2027-01-06' }, transparency: 'transparent' })).toBe(false);
});
test('取り消された予定は埋まりではない', () => {
  expect(isBusy({ status: 'cancelled' })).toBe(false);
});
test('ふつうの予定は埋まり', () => {
  expect(isBusy({ status: 'confirmed', start: { date: '2027-01-11' }, end: { date: '2027-01-12' } })).toBe(true);
});
test('終日の埋まり予定は丸一日', () => {
  const r = toRange({ start: { date: '2027-01-11' }, end: { date: '2027-01-12' } });
  expect(r.start.toISOString()).toBe('2027-01-10T15:00:00.000Z');
  expect(r.end.toISOString()).toBe('2027-01-11T15:00:00.000Z');
});
test('時刻つきの予定はその時刻のまま', () => {
  const r = toRange({ start: { dateTime: '2027-01-04T19:30:00+09:00' }, end: { dateTime: '2027-01-05T00:30:00+09:00' } });
  expect(r.start.toISOString()).toBe('2027-01-04T10:30:00.000Z');
  expect(r.end.toISOString()).toBe('2027-01-04T15:30:00.000Z');
});
