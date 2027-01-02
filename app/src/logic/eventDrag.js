// 予定をドラッグで動かしたり、伸び縮みさせたりするときの計算です。
import { jstDate, addDays } from './time.js';

const MINUTE = 60 * 1000;
export const STEP = 15 * MINUTE; // 15分きざみで動かします。

const snap = (time) => Math.round(time / STEP) * STEP;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * つかんだ場所から minutes 分だけ動かしたあとの、開始と終了を返します。
 * mode は 'move'（移動）、'start'（上の端）、'end'（下の端）です。ymd は指のある日、grabbed はつかみ始めた日です。
 */
export function dragTimes(mode, { start, end }, minutes, ymd, grabbed = ymd) {
  const from = start.getTime();
  const to = end.getTime();
  const dayStart = jstDate(ymd).getTime();
  const dayEnd = jstDate(addDays(ymd, 1)).getTime();
  const shift = minutes * MINUTE;
  if (mode === 'start') return { start: new Date(clamp(snap(from + shift), dayStart, to - STEP)), end };
  if (mode === 'end') return { start, end: new Date(clamp(snap(to + shift), from + STEP, dayEnd)) };
  // 前の日から続く予定を次の日の側でつかんだときは、始まりが前の日にあってもかまいません。
  const isTail = from < jstDate(grabbed).getTime();
  const moved = clamp(snap(from + shift), isTail ? dayStart - (to - from) : dayStart, dayEnd - STEP);
  return { start: new Date(moved), end: new Date(moved + (to - from)) };
}

/** その日に見えている部分を、0:00からの分数で返します。 */
export function clipToDay({ start, end }, ymd) {
  const dayStart = jstDate(ymd);
  return { from: Math.max(0, (start - dayStart) / MINUTE), to: Math.min(1440, (end - dayStart) / MINUTE) };
}
