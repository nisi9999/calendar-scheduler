// 設定の保存と読み出しです。この端末の中だけに保存します。
const KEY = 'cs.settings';
const DEFAULTS = { dayStart: '08:00', dayEnd: '22:00' };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const isValid = ({ dayStart, dayEnd }) => TIME.test(dayStart) && TIME.test(dayEnd) && dayStart < dayEnd;

export function getSettings() {
  try {
    const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) };
    return isValid(settings) ? settings : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

/** 正しい内容なら保存して true、おかしな内容（開始が終了以降など）なら保存せずに false を返します。 */
export function saveSettings(partial) {
  const next = { ...getSettings(), ...partial };
  if (!isValid(next)) return false;
  localStorage.setItem(KEY, JSON.stringify(next));
  return true;
}
