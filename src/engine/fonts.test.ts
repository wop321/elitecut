import { expect, test } from 'vitest';
import { closestWeight, readFont } from './fonts';

/** A font file with only the tables that say what it is. */
function font(tables: Record<string, number[]>) {
  const names = Object.entries(tables);
  const bytes: number[] = [0, 1, 0, 0, 0, names.length, 0, 0, 0, 0, 0, 0];
  let at = 12 + names.length * 16;
  for (const [tag, data] of names) {
    bytes.push(...[...tag].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, 0, 0, at >> 8, at & 255, 0, 0, data.length >> 8, data.length & 255);
    at += data.length;
  }
  return new Uint8Array([...bytes, ...names.flatMap(([, d]) => d)]).buffer;
}
const u16 = (...n: number[]) => n.flatMap((v) => [v >> 8, v & 255]);
const wide = (s: string) => [...s].flatMap((c) => u16(c.charCodeAt(0)));

test('fonts say their family, weight and slant', async () => {
  const [a, b] = [wide('My Font Black'), wide('My, "Font"')];
  const name = [...u16(0, 2, 30, 3, 1, 0x409, 1, a.length, 0, 3, 1, 0x409, 16, b.length, a.length), ...a, ...b];
  const os2 = [...u16(0, 0, 900), ...Array(56).fill(0), ...u16(1)];
  expect(await readFont(font({ name, 'OS/2': os2 }), 'x.ttf')).toEqual({ family: 'My Font', weight: '900', italic: true });
  const fvar = [...u16(1, 0, 16, 2, 1, 20, 0, 0), ...[...'wght'].map((c) => c.charCodeAt(0)), ...u16(200, 0, 400, 0, 800, 0, 0, 0)];
  expect((await readFont(font({ name, fvar }), 'x.ttf')).weight).toBe('200 800');
});

test('WOFF fonts are unpacked', async () => {
  const family = wide('Packed Packed Packed');
  const name = [...u16(0, 1, 18, 3, 1, 0x409, 1, family.length, 0), ...family];
  const packed = [...new Uint8Array(await new Response(new Blob([new Uint8Array(name)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())];
  expect(packed.length).toBeLessThan(name.length);
  const head = [...u16(0x774f, 0x4646, 0, 0, 0, 0, 1), ...Array(30).fill(0)];
  const entry = [...'name'].map((c) => c.charCodeAt(0)).concat(u16(0, 64, 0, packed.length, 0, name.length, 0, 0));
  expect((await readFont(new Uint8Array([...head, ...entry, ...packed]).buffer, 'x.woff')).family).toBe('Packed Packed Packed');
});

test('packed or damaged fonts are named after their file', async () => {
  const packed = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0]).buffer;
  expect(await readFont(packed, 'Open_Sans-SemiBoldItalic.woff2')).toEqual({ family: 'Open Sans', weight: '600', italic: true });
  expect(await readFont(new ArrayBuffer(2), 'Lobster.ttf')).toEqual({ family: 'Lobster', weight: '400', italic: false });
});

test('a font is used at a weight it has', () => {
  const fonts = [{ family: 'A', weight: '400', italic: false }, { family: 'B', weight: '100 800', italic: false }];
  expect(closestWeight(fonts, 'A', 700)).toBe(400);
  expect(closestWeight(fonts, 'B', 700)).toBe(700);
  expect(closestWeight(fonts, 'C', 700)).toBe(700);
});
