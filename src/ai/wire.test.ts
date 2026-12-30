import { expect, test } from 'vitest';
import { pack, planes, unpack } from './wire';

test('numbers arrive unchanged', () => {
  const sent = [
    { name: 'a', type: 'float32' as const, dims: [3], data: Float32Array.of(1.5, -2, 3) },
    { name: 'kept', type: 'float32' as const, dims: [9, 9], id: 'x1' },
    { name: 'p', type: 'picture' as const, dims: [1, 3, 1, 1], data: Uint8ClampedArray.of(1, 2, 3, 255) },
    { name: 'none', type: 'float32' as const, dims: [1, 0, 4], data: new Float32Array() },
    { name: 'b', type: 'int64' as const, dims: [1, 2], data: BigInt64Array.of(7n, -8n) },
  ];
  expect(unpack(pack(sent).buffer)).toEqual(sent);
});

test('a picture becomes three colour planes', () => {
  const [r1, r2, , g2, b1] = planes(Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 255));
  expect(r1).toBeCloseTo((1 - 0.485) / 0.229);
  expect(r2).toBeCloseTo(-0.485 / 0.229);
  expect(g2).toBeCloseTo((1 - 0.456) / 0.224);
  expect(b1).toBeCloseTo(-0.406 / 0.225);
});
