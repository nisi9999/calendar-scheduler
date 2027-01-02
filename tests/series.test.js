import { test, expect } from 'vitest';
import { splitSeries, changedLater, differsFromSeries, readRepeat } from '../app/src/logic/series.js';

const at = (ymd, hm) => ({ dateTime: `${ymd}T${hm}:00+09:00`, timeZone: 'Asia/Tokyo' });
const timed = (ymd, s, e) => ({ start: at(ymd, s), end: at(ymd, e) });
const gym = { id: 'm', summary: 'ジム', location: '駅前', colorId: '3', etag: 'x', iCalUID: 'u', ...timed('2027-01-04', '19:00', '20:00'), recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] };
const on = (ymd, extra = {}) => ({ ...gym, recurrence: undefined, id: `m_${ymd}`, recurringEventId: 'm', originalStartTime: at(ymd, '19:00'), ...timed(ymd, '19:00', '20:00'), ...extra });
const split = (options) => splitSeries({ master: gym, instance: on('2027-02-01'), instances: [], patch: {}, ...options });

test('過去は前の日までで区切り、選んだ回からは新しい内容にする', () => {
  const { past, next } = split({ patch: timed('2027-02-01', '20:00', '21:30') });
  expect(past).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131T145959Z']);
  expect(next).toEqual({ summary: 'ジム', location: '駅前', colorId: '3', ...timed('2027-02-01', '20:00', '21:30'), recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
});
test('最初の回なら、区切る過去は無い', () => {
  expect(split({ instance: on('2027-01-04') }).past).toBeNull();
});
test('別の曜日へ移すと、繰り返しの曜日と終わりの日も一緒に動く', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301T145959Z'] };
  expect(split({ master, patch: timed('2027-02-03', '19:00', '20:00') }).next.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20270303T145959Z']);
});
test('複数の曜日なら、動かした曜日だけを置き換える', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,TH'] };
  expect(split({ master, patch: timed('2027-02-02', '19:00', '20:00') }).next.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU,TH']);
});
test('回数で終わる繰り返しは、同じ最後の回で終わる', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=8'] };
  const { past, next } = split({ master, instances: [on('2027-02-01'), on('2027-02-15'), on('2027-02-22', { status: 'cancelled' })] });
  expect(past).toEqual(['RRULE:FREQ=WEEKLY;UNTIL=20270131T145959Z']);
  expect(next.recurrence[0]).toBe('RRULE:FREQ=WEEKLY;UNTIL=20270222T145959Z');
});
test('個別に消した回は、移したあとも復活しない', () => {
  const master = { ...gym, recurrence: [...gym.recurrence, 'EXDATE;TZID=Asia/Tokyo:20270111T190000,20270222T190000'] };
  const instances = [{ id: 'x', status: 'cancelled', originalStartTime: at('2027-02-08', '19:00') }, { id: 'y', status: 'cancelled', originalStartTime: at('2027-01-18', '19:00') }];
  const { past, next } = split({ master, instances, patch: timed('2027-02-02', '20:00', '21:00') });
  expect(past[1]).toBe(master.recurrence[1]);
  expect(next.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE;TZID=Asia/Tokyo:20270209T200000,20270223T200000']);
});
test('終日に変えると、終わりの日と消した回の書き方も終日用になる', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301T145959Z'] };
  const instances = [{ status: 'cancelled', originalStartTime: at('2027-02-08', '19:00') }];
  const { past, next } = split({ master, instances, patch: { start: { date: '2027-02-01' }, end: { date: '2027-02-02' } } });
  expect(past).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131T145959Z']);
  expect(next.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301', 'EXDATE;VALUE=DATE:20270208']);
});
test('終日の繰り返しは、日付だけで区切る', () => {
  const day = (ymd, next) => ({ start: { date: ymd }, end: { date: next } });
  const master = { ...gym, ...day('2027-01-04', '2027-01-05') };
  const instance = { ...master, recurringEventId: 'm', originalStartTime: { date: '2027-02-01' }, ...day('2027-02-01', '2027-02-02') };
  expect(split({ master, instance }).past).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131']);
  expect(split({ master, instance }).next).toMatchObject(day('2027-02-01', '2027-02-02'));
});
test('繰り返しの内容を変える・やめる', () => {
  expect(split({ repeat: 'RRULE:FREQ=DAILY;UNTIL=20270210T145959Z' }).next.recurrence).toEqual(['RRULE:FREQ=DAILY;UNTIL=20270210T145959Z']);
  expect(split({ repeat: null }).next.recurrence).toBeUndefined();
});
test('毎月◯日は、移した日付に置き換える', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'] };
  expect(split({ master, patch: timed('2027-02-05', '19:00', '20:00') }).next.recurrence).toEqual(['RRULE:FREQ=MONTHLY;BYMONTHDAY=5']);
});
test('第2火曜のような繰り返しは、時刻は変えられるが日付は動かさない', () => {
  const master = { ...gym, recurrence: ['RRULE:FREQ=MONTHLY;BYDAY=1MO'] };
  expect(split({ master, patch: timed('2027-02-01', '20:00', '21:00') }).next.recurrence).toEqual(['RRULE:FREQ=MONTHLY;BYDAY=1MO']);
  expect(() => split({ master, patch: timed('2027-02-02', '19:00', '20:00') })).toThrow('この予定のみ');
});
test('写し漏れが出るものは、分けずに理由を伝える', () => {
  for (const extra of [{ recurrence: ['RRULE:FREQ=DAILY', 'RDATE:20270105T100000Z'] }, { conferenceData: {} }, { attachments: [{}] }, { start: { ...gym.start, timeZone: 'America/New_York' } }]) {
    expect(() => split({ master: { ...gym, ...extra } })).toThrow('Googleカレンダーで');
  }
});
test('先の回を個別に変えてあれば見つける', () => {
  const instances = [on('2027-01-25', { summary: '前の回' }), on('2027-02-01'), on('2027-02-08', { location: '別館' }), on('2027-02-15', timed('2027-02-16', '19:00', '20:00')), on('2027-02-22'), { status: 'cancelled', originalStartTime: at('2027-03-01', '19:00') }];
  expect(changedLater({ master: gym, instance: on('2027-02-01'), instances }).map((e) => e.id)).toEqual(['m_2027-02-08', 'm_2027-02-15']);
  expect(differsFromSeries(on('2027-02-01'), gym)).toBe(false);
});
test('画面で直せる繰り返しだけを、入力欄の値にする', () => {
  const read = (rule) => readRepeat({ ...gym, recurrence: [`RRULE:${rule}`] });
  expect(read('FREQ=WEEKLY')).toMatchObject({ on: true, freq: 'WEEKLY', byDay: ['MO'], endType: 'none' });
  expect(read('FREQ=WEEKLY;BYDAY=TH,MO;UNTIL=20270301T145959Z')).toMatchObject({ byDay: ['MO', 'TH'], endType: 'until', until: '2027-03-01' });
  expect(read('FREQ=DAILY;COUNT=3')).toMatchObject({ freq: 'DAILY', endType: 'until', until: '2027-01-06' });
  expect(read('FREQ=MONTHLY;BYMONTHDAY=4')).toMatchObject({ freq: 'MONTHLY' });
  for (const rule of ['FREQ=YEARLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY;BYDAY=2TU']) expect(read(rule)).toBeNull();
});
