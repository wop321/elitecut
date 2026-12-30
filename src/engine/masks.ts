import type { Us } from '../model/types';

/** Width and height of a stored mask. It covers the whole picture, whatever its shape. */
export const MASK_SIZE = 256;
const CELLS = MASK_SIZE * MASK_SIZE;

/** A subject's outline over time, from the tracker. */
export interface MaskTrack {
  /** Source times of the masks, in order. */
  times: Us[];
  /** Left, top, right and bottom of the subject in each mask, 0..1. All 0 when it is out of view. */
  boxes: Float32Array;
  /** How sure the tracker is about each point: over 128 is inside, under is outside. */
  cells: Uint8Array<ArrayBuffer>;
}

/** Tracks by mask id. The export worker has its own copy. */
export const masks = new Map<string, MaskTrack>();

/** Bounds of the subject, or all zeros when there is none. */
export function boundsOfMask(cells: Uint8Array): [number, number, number, number] {
  let [x0, y0, x1, y1] = [MASK_SIZE, MASK_SIZE, -1, -1];
  for (let i = 0; i < CELLS; i++) {
    if (cells[i] <= 128) continue;
    const x = i % MASK_SIZE;
    const y = (i - x) / MASK_SIZE;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return [0, 0, 0, 0];
  return [x0 / MASK_SIZE, y0 / MASK_SIZE, (x1 + 1) / MASK_SIZE, (y1 + 1) / MASK_SIZE];
}

export function buildTrack(frames: { time: Us; cells: Uint8Array }[]): MaskTrack {
  const sorted = [...frames].sort((a, b) => a.time - b.time);
  const track: MaskTrack = {
    times: sorted.map((f) => f.time),
    boxes: new Float32Array(sorted.length * 4),
    cells: new Uint8Array(sorted.length * CELLS),
  };
  sorted.forEach((f, i) => {
    track.boxes.set(boundsOfMask(f.cells), i * 4);
    track.cells.set(f.cells, i * CELLS);
  });
  return track;
}

export const maskCells = (t: MaskTrack, index: number) => t.cells.subarray(index * CELLS, (index + 1) * CELLS);

export interface MaskMoment {
  /** The masks before and after, and how far between them. */
  a: number;
  b: number;
  mix: number;
  boxA: number[];
  boxB: number[];
  /** Where the subject is now. Both masks are moved here before they are blended. */
  box: number[];
}

const WHOLE = [0, 0, 1, 1];

export function maskAt(t: MaskTrack, time: Us): MaskMoment {
  let b = t.times.findIndex((x) => x > time);
  if (b < 0) b = t.times.length - 1;
  const a = b > 0 && t.times[b] > time ? b - 1 : b;
  const boxOf = (i: number) => [...t.boxes.subarray(i * 4, i * 4 + 4)];
  const [boxA, boxB] = [boxOf(a), boxOf(b)];
  const mix = a === b ? 0 : (time - t.times[a]) / (t.times[b] - t.times[a]);
  // Without a subject in both there is nothing to move between, so just switch over.
  if (boxA[2] === 0 || boxB[2] === 0) {
    return { a, b, mix: mix < 0.5 ? 0 : 1, boxA: WHOLE, boxB: WHOLE, box: WHOLE };
  }
  return { a, b, mix, boxA, boxB, box: boxA.map((v, i) => v + (boxB[i] - v) * mix) };
}

const gzip = (data: Blob, stream: CompressionStream | DecompressionStream) =>
  new Response(data.stream().pipeThrough(stream)).arrayBuffer();

export async function packMask(t: MaskTrack): Promise<ArrayBuffer> {
  return gzip(new Blob([Float64Array.of(t.times.length, ...t.times), t.cells]), new CompressionStream('gzip'));
}

export async function unpackMask(file: Blob): Promise<MaskTrack> {
  const data = await gzip(file, new DecompressionStream('gzip'));
  const count = new Float64Array(data, 0, 1)[0];
  const times = new Float64Array(data, 8, count);
  const cells = new Uint8Array(data, 8 + count * 8, count * CELLS);
  return buildTrack(Array.from(times, (time, i) => ({ time, cells: cells.subarray(i * CELLS, (i + 1) * CELLS) })));
}
