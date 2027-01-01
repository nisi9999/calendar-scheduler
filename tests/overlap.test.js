import { test, expect } from 'vitest';
import { findOverlaps, conflictsWith } from '../app/src/logic/overlap.js';

const ev = (id, from, to, extra = {}) => ({
  id,
  start: { dateTime: `2027-01-08T${from}:00+09:00` },
  end: { dateTime: `2027-01-08T${to}:00+09:00` },
  ...extra,
});
const a = ev('a', '17:00', '18:00');
const b = ev('b', '17:30', '18:30');
const c = ev('c', '18:30', '19:00');

test('重なる2件に印（ちょうど接するだけは重なりではない）', () => {
  expect([...findOverlaps([a, b, c])].sort()).toEqual(['a', 'b']);
});
test('空き扱いの予定とは重ならない', () => {
  expect(findOverlaps([a, ev('t', '17:00', '18:00', { transparency: 'transparent' })]).size).toBe(0);
});
test('長い予定の中に短い予定が2つあれば3件とも印', () => {
  const long = ev('long', '10:00', '16:00');
  expect([...findOverlaps([long, ev('x', '11:00', '12:00'), ev('y', '14:00', '15:00')])].sort()).toEqual(['long', 'x', 'y']);
});
test('conflictsWith は候補と重なる埋まり予定だけを返す', () => {
  const candidate = { start: new Date('2027-01-08T17:15:00+09:00'), end: new Date('2027-01-08T17:45:00+09:00') };
  const free = ev('t', '17:00', '18:00', { transparency: 'transparent' });
  expect(conflictsWith(candidate, [a, c, free]).map((e) => e.id)).toEqual(['a']);
});
