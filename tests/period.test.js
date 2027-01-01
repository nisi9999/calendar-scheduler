import { test, expect } from 'vitest';
import { weekRange, roundUp } from '../app/src/logic/period.js';

test('今週は今日から日曜まで、来週は月曜から日曜まで', () => {
  expect(weekRange('this', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-03' }); // 金曜
  expect(weekRange('next', '2027-01-01')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
});
test('日曜と月曜の境目', () => {
  expect(weekRange('this', '2027-01-03')).toEqual({ from: '2027-01-03', to: '2027-01-03' });
  expect(weekRange('next', '2027-01-03')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
  expect(weekRange('this', '2027-01-04')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
});
test('今の時刻を15分単位に切り上げる', () => {
  expect(roundUp(new Date('2027-01-01T16:31:20Z')).toISOString()).toBe('2027-01-01T16:45:00.000Z');
  expect(roundUp(new Date('2027-01-01T16:45:00Z')).toISOString()).toBe('2027-01-01T16:45:00.000Z');
});
