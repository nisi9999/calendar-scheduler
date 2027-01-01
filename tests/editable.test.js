import { test, expect } from 'vitest';
import { canEdit } from '../app/src/logic/editable.js';

const me = 'me@example.com';
const mine = { organizer: { self: true }, creator: { email: me } };

test('自分だけの予定は編集できる', () => {
  expect(canEdit(mine, me)).toBe(true);
  expect(canEdit({ ...mine, attendees: [{ email: 'Me@example.com' }] }, me)).toBe(true);
});
test('他の人が参加していれば編集できない', () => {
  expect(canEdit({ ...mine, attendees: [{ email: me }, { email: 'other@example.com' }] }, me)).toBe(false);
});
test('自分が主催者でなければ編集できない', () => {
  expect(canEdit({ organizer: { email: 'other@example.com' } }, me)).toBe(false);
  expect(canEdit({}, me)).toBe(false);
});
test('自分の別カレンダー（仕事など）に自分で作った予定は編集できる', () => {
  const work = { organizer: { email: 'x@group.calendar.google.com', self: true }, creator: { email: me }, accessRole: 'owner' };
  expect(canEdit(work, me)).toBe(true);
});
test('他の人が作った予定は編集できない', () => {
  expect(canEdit({ organizer: { self: true }, creator: { email: 'other@example.com' } }, me)).toBe(false);
});
test('祝日など閲覧専用カレンダーの予定は編集できない', () => {
  expect(canEdit({ ...mine, accessRole: 'reader' }, me)).toBe(false);
});
test('誕生日など特別な種類の予定は編集できない', () => {
  expect(canEdit({ ...mine, eventType: 'birthday' }, me)).toBe(false);
  expect(canEdit({ ...mine, eventType: 'default' }, me)).toBe(true);
});
