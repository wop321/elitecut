import { expect, test } from 'vitest';
import { toRuns } from './recorder';

test('even pictures become runs', () => {
  const pixels = new Uint32Array([7, 7, 7, 7, 7, 1, 2, 3, 3, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 5, 6]);
  expect([...toRuns(pixels)!]).toEqual([0x80000005, 7, 4, 1, 2, 3, 3, 0x8000000d, 9, 2, 5, 6]);
  expect(toRuns(Uint32Array.from({ length: 40 }, (_, i) => i))).toBeNull();
  expect([...toRuns(new Uint32Array(100))!]).toEqual([0x80000064, 0]);
});
