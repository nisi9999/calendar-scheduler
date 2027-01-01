// 横スワイプでページをめくるかどうかの判断です。距離はpx、速さは1ミリ秒あたりのpxです。
const START = 10;
const FAR = 0.25; // 幅のこの割合まで動かしたら、ゆっくりでもめくります。
const FAST = 0.4;

/** 動き始めた向きを返します。まだ分からないうちは null、縦のスクロールなら 'y' です。 */
export function swipeAxis(dx, dy) {
  if (Math.hypot(dx, dy) < START) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
}

/** 指を離したときに進む向きを返します。次へは 1、前へは -1、元に戻すなら 0 です。 */
export function pageTurn(dx, width, velocity) {
  if (Math.abs(velocity) >= FAST) return Math.sign(velocity) === Math.sign(dx) ? -Math.sign(dx) : 0;
  return Math.abs(dx) > width * FAR ? -Math.sign(dx) : 0;
}
