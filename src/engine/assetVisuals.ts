import { CanvasSink } from 'mediabunny';
import type { Asset } from '../model/types';
import type { MediaPool } from './mediaPool';

export const PEAKS_PER_SECOND = 50;
const THUMB_HEIGHT = 72;

export interface AssetVisuals {
  /** Evenly spaced over the asset. */
  thumbs: CanvasImageSource[];
  thumbInterval: number;
  thumbAspect: number;
  /** Loudest sample in each 1/PEAKS_PER_SECOND slice, 0..1. */
  peaks: Float32Array | null;
}

const visuals = new Map<string, AssetVisuals>();
const listeners = new Set<() => void>();
let queue: Promise<void> = Promise.resolve();

export const getVisuals = (assetId: string) => visuals.get(assetId);

export function onVisuals(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

const emit = () => listeners.forEach((fn) => fn());
const idle = () =>
  new Promise<void>((resolve) =>
    'requestIdleCallback' in window
      ? requestIdleCallback(() => resolve(), { timeout: 200 })
      : setTimeout(resolve, 16),
  );

/** Queues thumbnails and a waveform for an asset, one asset at a time. */
export function buildVisuals(pool: MediaPool, asset: Asset) {
  const run = async () => {
    try {
      await build(pool, asset);
    } catch (e) {
      if (pool.has(asset.id)) console.error(`No preview for ${asset.name}`, e);
    }
  };
  // Images are quick, so they need not wait behind long videos.
  if (asset.kind === 'image') void run();
  else queue = queue.then(run);
}

export const dropVisuals = (assetId: string) => visuals.delete(assetId);

async function build(pool: MediaPool, asset: Asset) {
  if (!pool.has(asset.id)) return;
  const v: AssetVisuals = {
    thumbs: [],
    thumbInterval: 1,
    thumbAspect: asset.width / asset.height || 1,
    peaks: null,
  };
  visuals.set(asset.id, v);

  if (asset.kind === 'image') {
    v.thumbs.push(await pool.bitmap(asset.id));
    emit();
    return;
  }
  const seconds = asset.duration / 1e6;

  if (asset.kind === 'video') {
    const track = (await pool.videoTrack(asset.id))!;
    const count = Math.max(1, Math.min(80, Math.ceil(seconds)));
    v.thumbInterval = seconds / count;
    const sink = new CanvasSink(track, { height: THUMB_HEIGHT });
    const times = Array.from({ length: count }, (_, i) => (i + 0.5) * v.thumbInterval);
    for await (const wrapped of sink.canvasesAtTimestamps(times)) {
      if (!pool.has(asset.id)) return;
      const last = v.thumbs.at(-1);
      if (wrapped) v.thumbs.push(wrapped.canvas);
      else if (last) v.thumbs.push(last);
      emit();
      await idle();
    }
  }

  if (asset.hasAudio) {
    const peaks = new Float32Array(Math.ceil(seconds * PEAKS_PER_SECOND) + 1);
    v.peaks = peaks;
    let work = 0;
    for await (const { buffer, timestamp } of (await pool.audioSink(asset.id)).buffers()) {
      if (!pool.has(asset.id)) return;
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 4) {
        const slot = Math.floor((timestamp + i / buffer.sampleRate) * PEAKS_PER_SECOND);
        const level = Math.abs(data[i]);
        if (slot >= 0 && level > peaks[slot]) peaks[slot] = level;
      }
      if (++work % 200 === 0) {
        emit();
        await idle();
      }
    }
    emit();
  }
}
