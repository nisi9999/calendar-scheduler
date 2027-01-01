import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { COLORS } from '../app/src/logic/themes.js';

const css = readFileSync(new URL('../app/styles.css', import.meta.url), 'utf8');
/** セレクターの並びに合うブロックの色を、後ろ優先で重ねます。 */
const varsOf = (...selectors) => Object.assign({}, ...selectors.map((selector) => {
  const block = [...css.matchAll(/^([^{}@/]+)\{([^{}]*)\}/gm)].find(([, head]) => head.split(',').some((part) => part.trim() === selector));
  if (!block) throw new Error(`${selector} がありません`);
  return Object.fromEntries([...block[2].matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6})/g)].map(([, name, value]) => [name, value]));
}));
function luminance(hex) {
  const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
const themes = COLORS.flatMap(([id]) => [
  [`${id}・ライト`, () => varsOf(':root', `[data-color="${id}"]`)],
  [`${id}・ダーク`, () => varsOf(':root', '[data-dark]', `[data-dark][data-color="${id}"]`)],
]);

test.each(themes)('%s は、どの文字も読みやすい濃さの差がある', (_, read) => {
  const v = read();
  const pairs = [['text', 'bg'], ['text', 'card'], ['text', 'soft'], ['sub', 'bg'], ['sub', 'card'], ['accent', 'bg'],
    ['accent', 'card'], ['accent', 'soft'], ['on-accent', 'accent'], ['danger', 'card'], ['warn', 'warn-bg']];
  const weak = pairs.filter(([a, b]) => !(contrast(v[a], v[b]) >= 4.5)).map((pair) => `${pair.join('/')} ${contrast(v[pair[0]], v[pair[1]]).toFixed(2)}`);
  expect(weak).toEqual([]);
});
