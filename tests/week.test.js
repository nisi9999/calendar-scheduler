import { test, expect } from 'vitest';
import { layoutDay, allDayBars, slotAt } from '../app/src/logic/week.js';

const timed = (id, start, end) => ({ id, start: { dateTime: `2027-01-${start}:00+09:00` }, end: { dateTime: `2027-01-${end}:00+09:00` } });
const allDay = (id, start, end) => ({ id, start: { date: `2027-01-${start}` }, end: { date: `2027-01-${end}` } });
const brief = (items) => items.map(({ event, from, to, lane, lanes }) => [event.id, from, to, lane, lanes]);

test('重ならない予定は1列、重なる予定は横に並べる', () => {
  const events = [timed('a', '05T10:00', '05T11:00'), timed('b', '05T10:30', '05T12:00'), timed('c', '05T12:00', '05T13:00')];
  expect(brief(layoutDay(events, '2027-01-05'))).toEqual([['a', 600, 660, 0, 2], ['b', 630, 720, 1, 2], ['c', 720, 780, 0, 1]]);
});
test('日をまたぐ予定は、それぞれの日に見える分だけ出す', () => {
  const events = [timed('bus', '05T19:30', '06T00:30')];
  expect(brief(layoutDay(events, '2027-01-05'))).toEqual([['bus', 1170, 1440, 0, 1]]);
  expect(brief(layoutDay(events, '2027-01-06'))).toEqual([['bus', 0, 30, 0, 1]]);
});
test('0:00に終わる予定は、翌日には出さない', () => {
  expect(layoutDay([timed('a', '05T22:00', '06T00:00')], '2027-01-06')).toEqual([]);
});
test('短い予定は30分の高さで描き、すぐ後の予定と文字が重ならないようにする', () => {
  const [a, b] = layoutDay([timed('a', '05T10:00', '05T10:10'), timed('b', '05T10:15', '05T11:00')], '2027-01-05');
  expect([a.drawTo, a.lane, b.lane, b.lanes]).toEqual([630, 0, 1, 2]);
});
test('終日の予定はマス目ではなく帯にし、表示する7日からはみ出した分は切る', () => {
  const events = [allDay('off', '03', '08'), timed('long', '06T12:00', '08T12:00')];
  expect(layoutDay(events, '2027-01-07')).toEqual([]);
  expect(allDayBars(events, '2027-01-05', 7).map(({ event, first, last }) => [event.id, first, last])).toEqual([['off', 0, 2], ['long', 2, 2]]);
});
test.each([[0, 0], [25, 0], [26, 30], [520, 600], [-10, 0], [9999, 1410]])('上から%ipxの位置は%i分（30分単位、その日の中に収める）', (y, minutes) => {
  expect(slotAt(y, 52)).toBe(minutes);
});
