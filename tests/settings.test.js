import { test, expect, beforeEach } from 'vitest';
import { stubStorage } from './helpers.js';
import { getSettings, saveSettings } from '../app/src/settings.js';

let storage;
beforeEach(() => { storage = stubStorage(); });

test('初期値は 08:00〜22:00', () => {
  expect(getSettings()).toEqual({ dayStart: '08:00', dayEnd: '22:00' });
});
test('変えた項目だけ保存される', () => {
  expect(saveSettings({ dayStart: '06:30' })).toBe(true);
  expect(getSettings()).toEqual({ dayStart: '06:30', dayEnd: '22:00' });
});
test.each([[{ dayStart: '23:00' }], [{ dayEnd: '08:00' }], [{ dayStart: '' }], [{ dayEnd: '25:00' }]])('不正な値 %o は保存しない', (partial) => {
  expect(saveSettings(partial)).toBe(false);
  expect(getSettings()).toEqual({ dayStart: '08:00', dayEnd: '22:00' });
});
test('保存内容が壊れていても初期値で動く', () => {
  storage.set('cs.settings', '{壊れた');
  expect(getSettings()).toEqual({ dayStart: '08:00', dayEnd: '22:00' });
});
