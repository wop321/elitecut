import type { VideoSample } from 'mediabunny';
import type { Us } from '../model/types';
import type { MediaPool } from './mediaPool';

/** A picture ready to be uploaded to the GPU. */
export interface Frame {
  /** Changes whenever the pixels change. */
  key: string;
  /** Display size, after rotation. */
  width: number;
  height: number;
  /** Clockwise degrees needed to show the pixels upright. */
  rotation: number;
  /** Source time of the picture, for video. */
  time?: Us;
  sample?: VideoSample;
  bitmap?: ImageBitmap;
  /** Number of the exporter's video stream that has the picture, in the desktop app. */
  stream?: number;
}

const sampleFrame = (assetId: string, sample: VideoSample): Frame => ({
  key: `${assetId}@${sample.microsecondTimestamp}`,
  width: sample.displayWidth,
  height: sample.displayHeight,
  rotation: sample.rotation,
  time: sample.microsecondTimestamp,
  sample,
});

export async function imageFrame(pool: MediaPool, assetId: string): Promise<Frame> {
  const bitmap = await pool.bitmap(assetId);
  return { key: assetId, width: bitmap.width, height: bitmap.height, rotation: 0, bitmap };
}

/** Container timestamps are rounded, so allow a frame to start slightly early. */
const TOLERANCE: Us = 1000;
/** Kept small: hardware decoders stall when too many of their frames are held. */
const READ_AHEAD = 4;

/** Decodes one clip forwards, a few frames ahead of where it is read. */
export class FrameStream {
  private queue: VideoSample[] = [];
  private current: VideoSample | null = null;
  private done = false;
  private closed = false;
  private wake: (() => void)[] = [];
  error: unknown = null;

  constructor(pool: MediaPool, private assetId: string, start: Us) {
    void this.pump(pool, start);
  }

  private notify() {
    const wake = this.wake;
    this.wake = [];
    for (const fn of wake) fn();
  }

  private changed = () => new Promise<void>((resolve) => this.wake.push(resolve));

  private async pump(pool: MediaPool, start: Us) {
    try {
      const sink = await pool.videoSink(this.assetId);
      if (this.closed) return;
      for await (const sample of sink.samples(start / 1e6)) {
        if (this.closed) {
          sample.close();
          break;
        }
        this.queue.push(sample);
        this.notify();
        while (this.queue.length >= READ_AHEAD && !this.closed) await this.changed();
        if (this.closed) break;
      }
    } catch (e) {
      this.error = e;
    } finally {
      this.done = true;
      this.notify();
    }
  }

  get ended() {
    return this.done && !this.queue.length;
  }

  /** The best frame decoded so far for `time`. Times must not go backwards. */
  peek(time: Us): Frame | null {
    let advanced = false;
    while (
      this.queue.length &&
      (!this.current || this.queue[0].microsecondTimestamp <= time + TOLERANCE)
    ) {
      this.current?.close();
      this.current = this.queue.shift()!;
      advanced = true;
    }
    if (advanced) this.notify();
    return this.current && sampleFrame(this.assetId, this.current);
  }

  /** The exact frame for `time`, waiting for the decoder when needed. */
  async frameAt(time: Us): Promise<Frame | null> {
    for (;;) {
      const frame = this.peek(time);
      if (this.queue.length || this.done || this.closed) return frame;
      await this.changed();
    }
  }

  close() {
    this.closed = true;
    this.current?.close();
    this.current = null;
    for (const s of this.queue) s.close();
    this.queue = [];
    this.notify();
  }
}

const CACHE_BYTES = 512 * 1024 * 1024;
const MAX_CACHED_WIDTH = 1920;

/**
 * Random-access frames for scrubbing. Keeps copies rather than decoder frames,
 * since holding decoder frames would stall the hardware decoder.
 */
export class FrameCache {
  private cache = new Map<string, Frame>();
  private bytes = 0;

  constructor(private pool: MediaPool) {}

  async get(assetId: string, time: Us, fps: number): Promise<Frame | null> {
    const key = `${assetId}#${Math.round((time * fps) / 1e6)}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const sink = await this.pool.videoSink(assetId);
    const sample =
      (await sink.getSample((time + TOLERANCE) / 1e6)) ?? (await sink.samples().next()).value;
    if (!sample) return null;
    const video = sample.toVideoFrame();
    try {
      const scale = Math.min(1, MAX_CACHED_WIDTH / video.displayWidth);
      const bitmap = await createImageBitmap(video, {
        resizeWidth: Math.round(video.displayWidth * scale),
        resizeHeight: Math.round(video.displayHeight * scale),
      });
      const frame: Frame = { ...sampleFrame(assetId, sample), sample: undefined, bitmap };
      this.cache.set(key, frame);
      this.bytes += bitmap.width * bitmap.height * 4;
      this.evict();
      return frame;
    } finally {
      video.close();
      sample.close();
    }
  }

  private evict() {
    for (const [key, frame] of this.cache) {
      if (this.bytes <= CACHE_BYTES) return;
      this.drop(key, frame);
    }
  }

  private drop(key: string, frame: Frame) {
    this.bytes -= frame.bitmap!.width * frame.bitmap!.height * 4;
    frame.bitmap!.close();
    this.cache.delete(key);
  }

  removeAsset(assetId: string) {
    for (const [key, frame] of this.cache) if (key.startsWith(`${assetId}#`)) this.drop(key, frame);
  }
}
