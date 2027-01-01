import { test, expect } from 'vitest';
import { findFreeSlots } from '../app/src/logic/freeSlots.js';

const now = new Date('2027-01-01T00:00:00+09:00');
const ev = (id, start, end, extra = {}) => ({
  id, start: { dateTime: `${start}:00+09:00` }, end: { dateTime: `${end}:00+09:00` }, ...extra,
});
const move = ev('m', '2027-01-04T19:30', '2027-01-05T00:30');
// 結果を日本時間の "MM-DD HH:MM-HH:MM" にして比べやすくします。
const jst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString();
const show = (slots) => slots.map((s) => `${jst(s.start).slice(5, 10)} ${jst(s.start).slice(11, 16)}-${jst(s.end).slice(11, 16)}`);
const find = (events, options, at = now) => show(findFreeSlots(events, { durationMin: 60, ...options }, at));

test('1/5は0:30まで移動だが8:00開始なので影響なし、1日まるごと空き', () => {
  const s = findFreeSlots([move], { from: '2027-01-05', to: '2027-01-05', durationMin: 60 }, now);
  expect(s).toHaveLength(1);
  expect(s[0].start.toISOString()).toBe('2027-01-04T23:00:00.000Z');
  expect(s[0].end.toISOString()).toBe('2027-01-05T13:00:00.000Z');
});
test('1/4は19:30から埋まるので 8:00-19:30 だけ', () => {
  expect(find([move], { from: '2027-01-04', to: '2027-01-04' })).toEqual(['01-04 08:00-19:30']);
});
test('dayStart=00:00 なら 1/5 は 0:30 から', () => {
  expect(find([move], { from: '2027-01-05', to: '2027-01-05', dayStart: '00:00' })).toEqual(['01-05 00:30-22:00']);
});
test('長さに満たない隙間は返さず、ぴったりの隙間は返す', () => {
  const events = [ev('a', '2027-01-08T08:00', '2027-01-08T18:00'), ev('b', '2027-01-08T18:20', '2027-01-08T19:00'), ev('c', '2027-01-08T19:30', '2027-01-08T22:00')];
  expect(find(events, { from: '2027-01-08', to: '2027-01-08', durationMin: 30 })).toEqual(['01-08 19:00-19:30']);
});
test('空き扱いの冬連休は無視', () => {
  const holiday = { id: 'h', start: { date: '2026-12-26' }, end: { date: '2027-01-06' }, transparency: 'transparent' };
  expect(find([holiday], { from: '2027-01-05', to: '2027-01-05' })).toEqual(['01-05 08:00-22:00']);
});
test('埋まり扱いの終日予定がある日は空きなし', () => {
  const allDay = { id: 'd', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } };
  expect(find([allDay], { from: '2027-01-05', to: '2027-01-06' })).toEqual(['01-06 08:00-22:00']);
});
test('順番がばらばらで重なり合う予定でも正しく引く', () => {
  const events = [ev('b', '2027-01-08T13:00', '2027-01-08T14:00'), ev('a', '2027-01-08T10:00', '2027-01-08T15:00')];
  expect(find(events, { from: '2027-01-08', to: '2027-01-08' })).toEqual(['01-08 08:00-10:00', '01-08 15:00-22:00']);
});
test('今より前の時間は除く', () => {
  expect(find([], { from: '2027-01-01', to: '2027-01-02' }, new Date('2027-01-01T16:30:00+09:00')))
    .toEqual(['01-01 16:30-22:00', '01-02 08:00-22:00']);
});
test('月をまたぐ期間でも1日ずつ進む', () => {
  expect(find([], { from: '2027-01-31', to: '2027-02-01' })).toEqual(['01-31 08:00-22:00', '02-01 08:00-22:00']);
});
