import { expect, test } from 'vitest';
import { MASK_SIZE as N } from '../engine/masks';
import { tidy } from './tidy';

test('specks go, while the subject and its larger parts stay', () => {
  const logits = new Float32Array(N * N).fill(-10);
  const fill = (x: number, y: number, size: number) => {
    for (let j = y; j < y + size; j++) logits.fill(10, j * N + x, j * N + x + size);
  };
  fill(20, 20, 60);
  fill(120, 20, 30);
  fill(200, 200, 6);
  const cells = tidy(logits, 0);
  const inside = (x: number, y: number) => cells[y * N + x] > 128;
  expect([inside(50, 50), inside(135, 35), inside(203, 203), inside(100, 50)]).toEqual([true, true, false, false]);
});
