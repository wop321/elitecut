import { expect, test } from 'vitest';
import { MASK_SIZE, buildTrack, maskAt, packMask, unpackMask } from './masks';

/** A square subject with its top left corner at (x, y). */
const square = (time: number, x: number, y: number, size = 64) => {
  const cells = new Uint8Array(MASK_SIZE ** 2);
  for (let j = y; j < y + size; j++) cells.fill(255, j * MASK_SIZE + x, j * MASK_SIZE + x + size);
  return { time, cells };
};

test('the subject moves smoothly between two masks', () => {
  const m = maskAt(buildTrack([square(100, 128, 0), square(0, 0, 0)]), 50);
  expect([m.a, m.b, m.mix]).toEqual([0, 1, 0.5]);
  expect(m.box).toEqual([0.25, 0, 0.5, 0.25]);
});

test('the first and last masks hold outside the tracked range', () => {
  const t = buildTrack([square(10, 0, 0), square(20, 64, 0)]);
  expect(maskAt(t, 0)).toMatchObject({ a: 0, b: 0, mix: 0 });
  expect(maskAt(t, 20)).toMatchObject({ a: 1, b: 1, mix: 0 });
  expect(maskAt(t, 99)).toMatchObject({ a: 1, b: 1, mix: 0 });
});

test('a subject that leaves the picture switches off instead of stretching', () => {
  const t = buildTrack([square(0, 0, 0), square(100, 0, 0, 0)]);
  expect(maskAt(t, 40)).toMatchObject({ mix: 0, box: [0, 0, 1, 1] });
  expect(maskAt(t, 60)).toMatchObject({ mix: 1, box: [0, 0, 1, 1] });
});

test('masks survive being stored', async () => {
  const t = buildTrack([square(0, 3, 5), square(166_667, 40, 7)]);
  expect(await unpackMask(new Blob([await packMask(t)]))).toEqual(t);
});
