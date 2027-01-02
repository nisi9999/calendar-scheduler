import { test, expect } from 'vitest';
import { dragTimes, clipToDay } from '../app/src/logic/eventDrag.js';

const d = (text) => new Date(`${text}:00+09:00`);
const event = { start: d('2027-01-05T10:00'), end: d('2027-01-05T11:00') };
const drag = (mode, minutes, range = event, ymd = '2027-01-05', grabbed = ymd) => {
  const { start, end } = dragTimes(mode, range, minutes, ymd, grabbed);
  return [start, end].map((date) => new Date(date.getTime() + 9 * 3600000).toISOString().slice(5, 16));
};
test('移動は長さを保ち、15分きざみにそろえる', () => {
  expect(drag('move', 40)).toEqual(['01-05T10:45', '01-05T11:45']);
  expect(drag('move', 1440, event, '2027-01-06')).toEqual(['01-06T10:00', '01-06T11:00']);
});
test('指のある日の0:00より前や、24:00より後には始まらない', () => {
  expect(drag('move', -900)).toEqual(['01-05T00:00', '01-05T01:00']);
  expect(drag('move', 600, event, '2027-01-06', '2027-01-05')).toEqual(['01-06T00:00', '01-06T01:00']);
  expect(drag('move', 900)).toEqual(['01-05T23:45', '01-06T00:45']);
});
test('下の端で終わり、上の端で始まりだけを動かす', () => {
  expect(drag('end', 50)).toEqual(['01-05T10:00', '01-05T11:45']);
  expect(drag('start', -20)).toEqual(['01-05T09:45', '01-05T11:00']);
});
test('15分より短くならず、その日の端を越えない', () => {
  expect(drag('end', -300)).toEqual(['01-05T10:00', '01-05T10:15']);
  expect(drag('start', 300)).toEqual(['01-05T10:45', '01-05T11:00']);
  expect(drag('end', 2000)).toEqual(['01-05T10:00', '01-06T00:00']);
  expect(drag('start', -2000)).toEqual(['01-05T00:00', '01-05T11:00']);
});
test('日をまたぐ予定は、次の日の側をつかんでも動かせる', () => {
  const night = { start: d('2027-01-05T22:00'), end: d('2027-01-06T01:00') };
  expect(drag('move', -60, night, '2027-01-06')).toEqual(['01-05T21:00', '01-06T00:00']);
  expect(drag('end', 30, night, '2027-01-06')).toEqual(['01-05T22:00', '01-06T01:30']);
  expect(clipToDay(night, '2027-01-06')).toEqual({ from: 0, to: 60 });
  expect(clipToDay(night, '2027-01-05')).toEqual({ from: 1320, to: 1440 });
});
