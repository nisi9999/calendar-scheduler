import { test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const app = new URL('../app/', import.meta.url);

test('オフライン用の一覧に、画面に必要なファイルがすべて入っている', () => {
  const source = readFileSync(new URL('sw.js', app), 'utf8');
  const listed = [...source.match(/const FILES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const actual = readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && entry.name !== 'sw.js')
    .map((entry) => `${entry.parentPath}/${entry.name}`.split('/app/').at(-1).replace(/^\/+/, ''));
  expect(listed.filter((file) => file !== './').sort()).toEqual(actual.sort());
});
test('manifest のアイコンは実在し、開始位置はアプリのフォルダ内', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', app)));
  expect(manifest).toMatchObject({ name: 'Calendar scheduler', display: 'standalone', start_url: './' });
  for (const { src, sizes } of manifest.icons) {
    const png = readFileSync(new URL(src, app));
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes); // PNGの幅と高さです
  }
});
