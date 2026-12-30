import { CanvasSink } from 'mediabunny';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { MASK_SIZE, boundsOfMask } from '../engine/masks';
import { MediaPool } from '../engine/mediaPool';
import type { Us } from '../model/types';
import { loadModel, sumProgress } from './download';
import { depthOf, tidy } from './tidy';

export interface MaskPoint {
  /** 0..1 across and down the upright picture. */
  x: number;
  y: number;
  /** False marks a part to leave out. */
  add: boolean;
}

export type MaskRequest =
  | { type: 'open'; file: File; image: boolean }
  /** Outlines what is at the points, in the frame at `time`. */
  | { type: 'look'; id: number; time: Us; points: MaskPoint[] }
  /** Follows an outline from the last look both ways, over a range of the source. */
  | { type: 'track'; choice: number; from: Us; to: Us };

export interface MaskFrame {
  time: Us;
  cells: Uint8Array<ArrayBuffer>;
}

export type MaskReply =
  | { type: 'progress'; stage: 'download' | 'track'; value: number }
  | { type: 'ready' }
  /** Three outlines, smallest first, and the one the model likes best. */
  | { type: 'looked'; id: number; outlines: Uint8Array<ArrayBuffer>[]; best: number }
  | { type: 'tracked'; frames: MaskFrame[]; lost: Us[] }
  | { type: 'error'; message: string };

const post = (m: MaskReply) => self.postMessage(m);

const MODEL =
  'https://huggingface.co/onnx-community/EdgeTAM-ONNX/resolve/9c77c7bff7fd0f3079585fa17af7f730ddc531ed/onnx/';
const SIZE = 1024;
const CELLS = MASK_SIZE * MASK_SIZE;
/** Time between outlines. The compositor moves the outline smoothly in between. */
const STEP: Us = 166_667;
/** Frames held at once while tracking backwards, since video only decodes forwards. */
const BATCH = 6;

// Its helper threads load this file again, so it must not be bundled into this one.
env.wasm.wasmPaths = { wasm: wasmUrl, mjs: moduleUrl };
env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, navigator.hardwareConcurrency >> 1)) : 1;

type Tensors = Record<string, Tensor>;
let encoder: InferenceSession;
let decoder: InferenceSession;
let sink: CanvasSink | null = null;
let still: ImageBitmap | null = null;

const canvas = new OffscreenCanvas(SIZE, SIZE);
const context = canvas.getContext('2d', { willReadFrequently: true })!;

interface Picture {
  time: Us;
  pixels: Uint8ClampedArray;
}

function read(source: CanvasImageSource, time: Us): Picture {
  context.drawImage(source, 0, 0, SIZE, SIZE);
  return { time, pixels: context.getImageData(0, 0, SIZE, SIZE).data };
}

/** Frames at the given times, which must be in order. */
async function* pictures(times: Us[]): AsyncGenerator<Picture> {
  if (still) {
    yield read(still, 0);
    return;
  }
  // A frame can start slightly late, as files round their times.
  for await (const frame of sink!.canvasesAtTimestamps(times.map((t) => (t + 1000) / 1e6))) {
    if (frame) yield read(frame.canvas, Math.round(frame.timestamp * 1e6));
  }
}

const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

async function encode({ pixels }: Picture): Promise<Tensors> {
  const count = SIZE * SIZE;
  const input = new Float32Array(count * 3);
  for (let c = 0; c < 3; c++) {
    const scale = 1 / 255 / SPREAD[c];
    const shift = MEAN[c] / SPREAD[c];
    for (let i = 0, k = c * count; i < count; i++) input[k + i] = pixels[i * 4 + c] * scale - shift;
  }
  return encoder.run({ pixel_values: new Tensor('float32', input, [1, 3, SIZE, SIZE]) });
}

interface Guess {
  cells: Uint8Array<ArrayBuffer>;
  area: number;
  score: number;
}

/** The model's three guesses, smallest first. */
async function outline(features: Tensors, points: MaskPoint[], box?: number[]) {
  const result = (await decoder.run({
    ...features,
    input_points: new Tensor('float32', points.flatMap((p) => [p.x * SIZE, p.y * SIZE]), [1, 1, points.length, 2]),
    input_labels: new Tensor('int64', BigInt64Array.from(points, (p) => (p.add ? 1n : 0n)), [1, 1, points.length]),
    input_boxes: new Tensor('float32', box ? box.map((v) => v * SIZE) : [], [1, box ? 1 : 0, 4]),
  })) as Tensors;
  const logits = result.pred_masks.data as Float32Array;
  const scores = result.iou_scores.data as Float32Array;
  const guesses = [0, 1, 2].map((k): Guess => {
    const cells = tidy(logits, k * CELLS);
    const area = cells.reduce((n, v) => n + (v > 128 ? 1 : 0), 0);
    return { cells, area, score: scores[k] };
  });
  return {
    guesses: guesses.sort((a, b) => a.area - b.area),
    present: (result.object_score_logits.data as Float32Array)[0],
  };
}

/** Average look of the subject, to notice when the tracker has moved to something else. */
function lookOf(features: Tensors, cells: Uint8Array): Float32Array {
  const map = features['image_embeddings.2'];
  const [, depth, height, width] = map.dims;
  const data = map.data as Float32Array;
  const sum = new Float32Array(depth);
  const [stepX, stepY] = [MASK_SIZE / width, MASK_SIZE / height];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = Math.floor((y + 0.5) * stepY) * MASK_SIZE + Math.floor((x + 0.5) * stepX);
      if (cells[cell] <= 128) continue;
      for (let d = 0; d < depth; d++) sum[d] += data[(d * height + y) * width + x];
    }
  }
  const length = Math.hypot(...sum) || 1;
  return sum.map((v) => v / length);
}

const alike = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);

/** Overlap of an outline with an earlier one that has moved by (dx, dy) cells. */
function overlap(cells: Uint8Array, before: Uint8Array, dx: number, dy: number) {
  let both = 0;
  let either = 0;
  for (let y = 0; y < MASK_SIZE; y++) {
    const from = y - dy;
    for (let x = 0; x < MASK_SIZE; x++) {
      const a = cells[y * MASK_SIZE + x] > 128;
      const inside = from >= 0 && from < MASK_SIZE && x - dx >= 0 && x - dx < MASK_SIZE;
      const b = inside && before[from * MASK_SIZE + x - dx] > 128;
      if (a && b) both++;
      if (a || b) either++;
    }
  }
  return either ? both / either : 0;
}

/** The centre of mass, 0..1. It moves more steadily than the edges do. */
function centreOf(cells: Uint8Array) {
  let [x, y, count] = [0, 0, 0];
  for (let i = 0; i < CELLS; i++) {
    if (cells[i] <= 128) continue;
    x += i % MASK_SIZE;
    y += Math.floor(i / MASK_SIZE);
    count++;
  }
  return [x, y].map((v) => v / (count || 1) / MASK_SIZE);
}

/** Points well inside an outline and apart from each other, the deepest first. */
function pointsInside(cells: Uint8Array, count: number) {
  const n = MASK_SIZE;
  const depth = depthOf((i) => cells[i] > 128);
  const points: { x: number; y: number }[] = [];
  while (points.length < count) {
    let best = -1;
    let most = 0;
    for (let i = 0; i < CELLS; i++) {
      if (depth[i] < 2) continue;
      const [x, y] = [i % n, Math.floor(i / n)];
      const apart = points.reduce((d, p) => Math.min(d, Math.hypot(p.x - x, p.y - y)), points.length ? Infinity : 1);
      const value = depth[i] * apart;
      if (value > most) [most, best] = [value, i];
    }
    if (best < 0) break;
    points.push({ x: best % n, y: Math.floor(best / n) });
  }
  return points.map((p) => ({ x: (p.x + 0.5) / n, y: (p.y + 0.5) / n }));
}

/** Points just outside an outline, one on each side of it. */
function pointsAround(cells: Uint8Array, box: number[]) {
  const n = MASK_SIZE;
  const depth = depthOf((i) => cells[i] <= 128);
  const [cx, cy] = [((box[0] + box[2]) / 2) * n, ((box[1] + box[3]) / 2) * n];
  const gap = Math.max(5, (Math.max(box[2] - box[0], box[3] - box[1]) * n) / 8);
  const points: { x: number; y: number }[] = [];
  for (let k = 0; k < 6; k++) {
    const angle = ((k + 0.5) / 6) * 2 * Math.PI;
    for (let r = 2, inside = true; r < n; r++) {
      const [x, y] = [Math.round(cx + Math.cos(angle) * r), Math.round(cy + Math.sin(angle) * r)];
      if (x < 1 || y < 1 || x >= n - 1 || y >= n - 1) break;
      inside = Math.hypot(((x - cx) / n) / (box[2] - box[0]), ((y - cy) / n) / (box[3] - box[1])) < 0.5;
      if (!inside && depth[y * n + x] >= gap) {
        points.push({ x: (x + 0.5) / n, y: (y + 0.5) / n });
        break;
      }
    }
  }
  return points;
}

const SHADES = 6;

/** How much of the subject is each colour. */
function colorsOf({ pixels }: Picture, cells: Uint8Array): Float32Array {
  const counts = new Float32Array(SHADES ** 3);
  const step = SIZE / MASK_SIZE;
  let total = 0;
  for (let i = 0; i < CELLS; i++) {
    if (cells[i] <= 128) continue;
    const at = (Math.floor(i / MASK_SIZE) * step * SIZE + (i % MASK_SIZE) * step) * 4;
    const [r, g, b] = [0, 1, 2].map((c) => Math.min(SHADES - 1, Math.floor((pixels[at + c] / 256) * SHADES)));
    counts[(r * SHADES + g) * SHADES + b]++;
    total++;
  }
  return counts.map((v) => v / (total || 1));
}

/** 1 for the same mix of colours, 0 for nothing in common. */
const sameColors = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + Math.sqrt(v * b[i]), 0);

let looked: { time: Us; features: Tensors; picture: Picture; guesses: Guess[] } | null = null;
let seen: { asked: Us; time: Us; features: Tensors; picture: Picture } | null = null;

async function look(id: number, time: Us, points: MaskPoint[]) {
  if (seen?.asked !== time) {
    const picture = (await pictures([time]).next()).value as Picture | undefined;
    if (!picture) throw new Error('That frame could not be read');
    seen = { asked: time, time: picture.time, picture, features: await encode(picture) };
  }
  const { guesses } = await outline(seen.features, points);
  looked = { ...seen, guesses };
  const best = guesses.reduce((b, g, i) => (g.score > guesses[b].score ? i : b), 0);
  post({ type: 'looked', id, outlines: guesses.map((g) => g.cells), best });
}

/** Give up after the subject has been gone for this many outlines in a row. */
const PATIENCE = 6;
const MIN_ALIKE = 0.6;
const MIN_OVERLAP = 0.25;
const MIN_COLOR = 0.5;

async function track(choice: number, from: Us, to: Us) {
  const seed = looked!;
  const frames: MaskFrame[] = [{ time: seed.time, cells: seed.guesses[choice].cells }];
  if (still) return post({ type: 'tracked', frames, lost: [] });

  const times = (start: Us, direction: 1 | -1) => {
    const end = direction > 0 ? to : from;
    const list: Us[] = [];
    for (let t = start + direction * STEP; (end - t) * direction > 0; t += direction * STEP) list.push(t);
    if ((end - start) * direction > 1000) list.push(end);
    return list;
  };
  const forward = times(seed.time, 1);
  const backward = times(seed.time, -1);
  const total = Math.max(1, forward.length + backward.length);
  let done = 0;
  const lost: Us[] = [];
  const first = seed.guesses[choice];
  const reference = lookOf(seed.features, first.cells);
  const palette = colorsOf(seed.picture, first.cells);

  const follow = async (source: AsyncGenerator<Picture>) => {
    let last = first.cells;
    let size = first.area;
    let colors = palette;
    let box = boundsOfMask(last);
    let centre = centreOf(last);
    let velocity = [0, 0];
    let lastTime = seed.time;
    let missed = 0;
    let lastSeen = seed.time;
    for await (const picture of source) {
      post({ type: 'progress', stage: 'track', value: Math.min(1, ++done / total) });
      if (picture.time === lastTime) continue;
      lastTime = picture.time;
      const features = await encode(picture);
      const [dx, dy] = velocity;
      const clamp = (v: number) => Math.max(0, Math.min(1, v));
      const move = (add: boolean) => (p: { x: number; y: number }) => ({ x: clamp(p.x + dx), y: clamp(p.y + dy), add });
      const inside = pointsInside(last, 3).map(move(true));
      const around = pointsAround(last, box).map(move(false));
      const pad = 0.04 + missed * 0.03;
      const [w, h] = [box[2] - box[0], box[3] - box[1]];
      const area = [box[0] + dx - w * pad, box[1] + dy - h * pad, box[2] + dx + w * pad, box[3] + dy + h * pad].map(clamp);
      // Each way of asking fails on different frames, and asking is quick once a frame is read.
      const answers = [
        await outline(features, inside.slice(0, 1), area),
        await outline(features, [...inside, ...around], area),
        await outline(features, [...inside, ...around]),
      ];
      const present = Math.max(...answers.map((a) => a.present));
      const [cx, cy] = [Math.round(dx * MASK_SIZE), Math.round(dy * MASK_SIZE)];
      const rated = answers.flatMap((a) => a.guesses).map((g) => {
        const shades = colorsOf(picture, g.cells);
        const rating = {
          overlap: overlap(g.cells, last, cx, cy),
          alike: g.area ? alike(lookOf(features, g.cells), reference) : 0,
          // The light can change slowly, so recent colours count as well as the first.
          color: (sameColors(shades, palette) + sameColors(shades, colors)) / 2,
          growth: Math.abs(Math.log((g.area + 1) / size)),
        };
        return { ...g, ...rating, shades, total: rating.overlap + rating.alike + 2 * rating.color - rating.growth };
      });
      const best = rated.reduce((a, b) => (b.total > a.total ? b : a));
      if (present < 0 || best.overlap < MIN_OVERLAP || best.alike < MIN_ALIKE || best.color < MIN_COLOR) {
        frames.push({ time: picture.time, cells: new Uint8Array(CELLS) });
        velocity = [0, 0];
        if (++missed >= PATIENCE) {
          lost.push(lastSeen);
          return;
        }
        continue;
      }
      frames.push({ time: picture.time, cells: best.cells });
      const next = centreOf(best.cells);
      velocity = missed ? [0, 0] : [next[0] - centre[0], next[1] - centre[1]];
      centre = next;
      box = boundsOfMask(best.cells);
      last = best.cells;
      size = best.area;
      colors = colors.map((v, i) => v * 0.8 + best.shades[i] * 0.2);
      lastSeen = picture.time;
      missed = 0;
    }
  };

  async function* reversed(list: Us[]) {
    for (let i = 0; i < list.length; i += BATCH) {
      const batch: Picture[] = [];
      for await (const p of pictures(list.slice(i, i + BATCH).reverse())) batch.push(p);
      yield* batch.reverse();
    }
  }
  await follow(pictures(forward));
  done = forward.length;
  await follow(reversed(backward));
  post({ type: 'tracked', frames, lost });
}

async function open(file: File, image: boolean) {
  if (image) still = await createImageBitmap(file);
  else {
    const pool = new MediaPool();
    pool.add('file', file);
    const video = await pool.videoTrack('file');
    if (!video) throw new Error('This clip has no picture');
    sink = new CanvasSink(video, { width: SIZE, height: SIZE, fit: 'fill', poolSize: 2 });
  }
  const part = sumProgress((value) => post({ type: 'progress', stage: 'download', value }));
  const session = async (name: string) => {
    const [model, weights] = await Promise.all([
      loadModel(`${MODEL}${name}.onnx`, part()),
      loadModel(`${MODEL}${name}.onnx_data`, part()),
    ]);
    return () =>
      InferenceSession.create(model, {
        executionProviders: ['wasm'],
        externalData: [{ path: `${name}.onnx_data`, data: weights }],
      });
  };
  const [a, b] = await Promise.all([session('vision_encoder'), session('prompt_encoder_mask_decoder')]);
  encoder = await a();
  decoder = await b();
  post({ type: 'ready' });
}

// Requests run one after another.
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<MaskRequest>) => {
  queue = queue
    .then(() => {
      if (data.type === 'open') return open(data.file, data.image);
      if (data.type === 'look') return look(data.id, data.time, data.points);
      return track(data.choice, data.from, data.to);
    })
    .catch((e) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
};
