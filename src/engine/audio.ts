import type { WrappedAudioBuffer } from 'mediabunny';
import { clipEnd, findAsset } from '../model/ops';
import type { Project, Us } from '../model/types';
import type { MediaPool } from './mediaPool';
import { transitionDuration } from './renderGraph';

export interface AudioSegment {
  assetId: string;
  start: Us;
  end: Us;
  sourceStart: Us;
  volume: number;
  fadeIn: Us;
  fadeOut: Us;
}

/** Everything audible. Transitions fade the outgoing clip into the incoming one. */
export function audioSegments(p: Project): AudioSegment[] {
  const segments: AudioSegment[] = [];
  for (const track of p.tracks) {
    if (track.muted) continue;
    track.clips.forEach((clip, i) => {
      const asset = findAsset(p, clip.assetId);
      const volume = clip.volume * (track.volume ?? 1);
      if (!asset?.hasAudio || volume <= 0) return;
      const next = track.clips[i + 1];
      const end = clipEnd(clip);
      const spare = asset.duration - clip.outPoint;
      const tail = next?.start === end ? Math.min(transitionDuration(next), Math.max(0, spare)) : 0;
      segments.push({
        assetId: asset.id,
        start: clip.start,
        end: end + tail,
        sourceStart: clip.inPoint,
        volume,
        fadeIn: transitionDuration(clip),
        fadeOut: tail,
      });
    });
  }
  return segments;
}

function gainAt(s: AudioSegment, t: Us): number {
  let g = s.volume;
  if (s.fadeIn && t < s.start + s.fadeIn) g *= Math.max(0, (t - s.start) / s.fadeIn);
  if (s.fadeOut && t > s.end - s.fadeOut) g *= Math.max(0, (s.end - t) / s.fadeOut);
  return g;
}

/** Creates the segment's fader. Timeline time `origin` plays at context time `at`. */
function createFader(
  ctx: BaseAudioContext,
  dest: AudioNode,
  s: AudioSegment,
  origin: Us,
  at: number,
): GainNode {
  const node = ctx.createGain();
  const from = Math.max(origin, s.start);
  const when = (t: Us) => Math.max(0, at + (t - origin) / 1e6);
  node.gain.setValueAtTime(gainAt(s, from), when(from));
  for (const t of [s.start + s.fadeIn, s.end - s.fadeOut, s.end].sort((a, b) => a - b)) {
    if (t > from) node.gain.linearRampToValueAtTime(gainAt(s, t), when(t));
  }
  node.connect(dest);
  return node;
}

function scheduleBuffer(
  ctx: BaseAudioContext,
  dest: AudioNode,
  s: AudioSegment,
  { buffer, timestamp }: WrappedAudioBuffer,
  origin: Us,
  at: number,
): AudioBufferSourceNode | null {
  const when = at + (s.start - origin - s.sourceStart) / 1e6 + timestamp;
  const earliest = Math.max(at + (s.start - origin) / 1e6, at, ctx.currentTime);
  const offset = Math.max(0, earliest - when);
  const duration = Math.min(buffer.duration, at + (s.end - origin) / 1e6 - when) - offset;
  if (duration <= 0) return null;
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(dest);
  // Passing a duration only when needed avoids rounding gaps between buffers.
  if (offset + duration < buffer.duration) node.start(when + offset, offset, duration);
  else node.start(when + offset, offset);
  return node;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LOOK_AHEAD = 1.5;

/** Plays the timeline's audio live, decoding a little ahead of the clock. */
export class AudioPlayback {
  private stopped = false;
  private nodes = new Set<AudioNode>();

  constructor(
    private ctx: AudioContext,
    private dest: AudioNode,
    private pool: MediaPool,
    project: Project,
    private origin: Us,
    private at: number,
  ) {
    for (const s of audioSegments(project)) {
      if (s.end > origin && pool.has(s.assetId)) {
        void this.run(s).catch((e) => console.error('Audio playback failed', e));
      }
    }
  }

  private async waitUntil(contextTime: number) {
    while (!this.stopped && this.ctx.currentTime + LOOK_AHEAD < contextTime) await sleep(100);
  }

  private async run(s: AudioSegment) {
    const { ctx, dest, origin, at } = this;
    await this.waitUntil(at + (s.start - origin) / 1e6);
    if (this.stopped) return;
    const fader = createFader(ctx, dest, s, origin, at);
    this.nodes.add(fader);
    const skip = Math.max(0, origin - s.start);
    const sink = await this.pool.audioSink(s.assetId);
    const from = (s.sourceStart + skip) / 1e6;
    const to = (s.sourceStart + s.end - s.start) / 1e6;
    for await (const wrapped of sink.buffers(from, to)) {
      if (this.stopped) return;
      const node = scheduleBuffer(ctx, fader, s, wrapped, origin, at);
      if (node) {
        this.nodes.add(node);
        node.onended = () => this.nodes.delete(node);
      }
      await this.waitUntil(at + (s.start - origin - s.sourceStart) / 1e6 + wrapped.timestamp);
      if (this.stopped) return;
    }
  }

  stop() {
    this.stopped = true;
    for (const n of this.nodes) n.disconnect();
    this.nodes.clear();
  }
}

/** Renders one stretch of the timeline's audio, as planar stereo samples. */
export async function mixAudio(
  pool: MediaPool,
  project: Project,
  startFrame: number,
  frames: number,
): Promise<Float32Array<ArrayBuffer>> {
  const { sampleRate } = project.settings;
  const ctx = new OfflineAudioContext(2, frames, sampleRate);
  const origin = (startFrame / sampleRate) * 1e6;
  const end = origin + (frames / sampleRate) * 1e6;
  await Promise.all(
    audioSegments(project)
      .filter((s) => s.start < end && s.end > origin)
      .map(async (s) => {
        const fader = createFader(ctx, ctx.destination, s, origin, 0);
        const sink = await pool.audioSink(s.assetId);
        const from = (s.sourceStart + Math.max(0, origin - s.start)) / 1e6;
        const to = (s.sourceStart + Math.min(end, s.end) - s.start) / 1e6;
        for await (const w of sink.buffers(from, to)) scheduleBuffer(ctx, fader, s, w, origin, 0);
      }),
  );
  const mixed = await ctx.startRendering();
  const out = new Float32Array(frames * 2);
  out.set(mixed.getChannelData(0), 0);
  out.set(mixed.getChannelData(1), frames);
  return out;
}
