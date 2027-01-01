import { test, expect } from 'vitest';
import { swipeAxis, pageTurn } from '../app/src/logic/swipe.js';

test('少し動いただけでは決めず、はっきり横に動いたときだけスワイプとみなす', () => {
  expect(swipeAxis(5, 2)).toBeNull();
  expect(swipeAxis(-14, 4)).toBe('x');
  expect(swipeAxis(12, 30)).toBe('y');
  expect(swipeAxis(12, 12)).toBe('y');
});
test('左へ動かすと次、右へ動かすと前に進む', () => {
  expect(pageTurn(-300, 800, 0)).toBe(1);
  expect(pageTurn(300, 800, 0)).toBe(-1);
});
test('少しだけなら戻り、短くても素早くはじけば進む', () => {
  expect(pageTurn(-80, 800, -0.1)).toBe(0);
  expect(pageTurn(-80, 800, -0.8)).toBe(1);
  expect(pageTurn(80, 800, 0.8)).toBe(-1);
});
test('大きく動かしても、最後に逆へはじいたら戻る', () => {
  expect(pageTurn(-300, 800, 0.8)).toBe(0);
});
