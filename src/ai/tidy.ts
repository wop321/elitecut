import { MASK_SIZE } from '../engine/masks';

const N = MASK_SIZE;
/** Islands smaller than this part of the main one are noise. */
const SMALL = 0.06;
/** Cells this far from the edge are fully in or out, so doubts there never show. */
const EDGE = 3;
const OUTSIDE = 72;
const INSIDE = 184;

/** How far each cell is from the nearest one that is not wanted, in cells. */
export function depthOf(wanted: (i: number) => boolean) {
  const depth = new Uint16Array(N * N);
  for (let i = 0; i < depth.length; i++) {
    if (wanted(i)) depth[i] = Math.min(i % N ? depth[i - 1] : N, i >= N ? depth[i - N] : N) + 1;
  }
  for (let i = depth.length - 1; i >= 0; i--) {
    if (!depth[i]) continue;
    const [right, below] = [i % N < N - 1 ? depth[i + 1] : N, i < N * (N - 1) ? depth[i + N] : N];
    depth[i] = Math.min(depth[i], Math.min(right, below) + 1);
  }
  return depth;
}

/** Evens out ragged edges, and removes specks that are apart from the subject. */
export function tidy(logits: ArrayLike<number>, offset: number): Uint8Array<ArrayBuffer> {
  const cells = new Uint8Array(N * N);
  const at = (x: number, y: number) =>
    logits[offset + Math.max(0, Math.min(N - 1, y)) * N + Math.max(0, Math.min(N - 1, x))];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const sides = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1);
      const corners = at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1);
      const value = (at(x, y) * 4 + sides * 2 + corners) / 16;
      cells[y * N + x] = Math.max(0, Math.min(255, Math.round(value * 8 + 128)));
    }
  }

  const island = new Uint16Array(N * N);
  const sizes = [0];
  const stack: number[] = [];
  const visit = (i: number) => {
    if (cells[i] <= 128 || island[i]) return;
    island[i] = sizes.length - 1;
    stack.push(i);
  };
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] <= 128 || island[start]) continue;
    sizes.push(0);
    visit(start);
    while (stack.length) {
      const i = stack.pop()!;
      sizes[island[i]]++;
      if (i % N) visit(i - 1);
      if (i % N < N - 1) visit(i + 1);
      if (i >= N) visit(i - N);
      if (i < N * (N - 1)) visit(i + N);
    }
  }
  const least = Math.max(...sizes) * SMALL;
  for (let i = 0; i < cells.length; i++) if (sizes[island[i]] < least && island[i]) cells[i] = OUTSIDE;

  const inside = depthOf((i) => cells[i] > 128);
  const outside = depthOf((i) => cells[i] <= 128);
  for (let i = 0; i < cells.length; i++) {
    if (inside[i] > EDGE) cells[i] = Math.max(cells[i], INSIDE);
    else if (outside[i] > EDGE) cells[i] = Math.min(cells[i], OUTSIDE);
  }
  return cells;
}
