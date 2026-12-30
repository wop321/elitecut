import type { WrappedAudioBuffer } from 'mediabunny';
import { clipEnd, findAsset } from '../model/ops';
import type { Project, Us } from '../model/types';
import type { MediaPool } from './mediaPool';
import { transitionDuration } from './renderGraph';

export interface AudioSegment {
  assetId: string;
  trackId: string;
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
  const solo = p.tracks.some((t) => t.solo);
  for (const track of p.tracks) {
    if (track.muted || (solo && !track.solo)) continue;
    track.clips.forEach((clip, i) => {
      const asset = findAsset(p, clip.assetId);
      if (!asset?.hasAudio || clip.volume <= 0) return;
      const next = track.clips[i + 1];
      const end = clipEnd(clip);
      const spare = asset.duration - clip.outPoint;
      const tail = next?.start === end ? Math.min(transitionDuration(next), Math.max(0, spare)) : 0;
      segments.push({
        assetId: asset.id,
        trackId: track.id,
        start: clip.start,
        end: end + tail,
        sourceStart: clip.inPoint,
        volume: clip.volume,
        fadeIn: transitionDuration(clip),
        fadeOut: tail,
      });
    });
  }
  return segments;
}

/** One mixer strip per track: equalizer, pan, then level, into a master level. */
export class MixGraph {
  private strips = new Map<string, { eq: BiquadFilterNode[]; pan: StereoPannerNode; out: GainNode }>();
  private master: GainNode;

  constructor(private ctx: BaseAudioContext, dest: AudioNode) {
    this.master = ctx.createGain();
    this.master.connect(dest);
  }

  private strip(trackId: string) {
    let strip = this.strips.get(trackId);
    if (!strip) {
      const { ctx } = this;
      const filter = (type: BiquadFilterType, frequency: number) =>
        new BiquadFilterNode(ctx, { type, frequency, Q: 0.8 });
      const eq = [filter('lowshelf', 180), filter('peaking', 1200), filter('highshelf', 5000)];
      const pan = ctx.createStereoPanner();
      const out = ctx.createGain();
      eq[0].connect(eq[1]).connect(eq[2]).connect(pan).connect(out).connect(this.master);
      strip = { eq, pan, out };
      this.strips.set(trackId, strip);
    }
    return strip;
  }

  input = (trackId: string): AudioNode => this.strip(trackId).eq[0];
  output = (trackId: string): AudioNode => this.strip(trackId).out;

  /** Applies mixer settings, gliding when already playing. */
  update(p: Project, glide = 0) {
    const set = (param: AudioParam, value: number) => {
      if (glide) param.setTargetAtTime(value, this.ctx.currentTime, glide);
      else param.value = value;
    };
    set(this.master.gain, p.masterVolume ?? 1);
    for (const t of p.tracks) {
      if (t.kind === 'text') continue;
      const { eq, pan, out } = this.strip(t.id);
      set(eq[0].gain, t.eq?.low ?? 0);
      set(eq[1].gain, t.eq?.mid ?? 0);
      set(eq[2].gain, t.eq?.high ?? 0);
      set(pan.pan, t.pan ?? 0);
      set(out.gain, t.volume ?? 1);
    }
  }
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
    private mix: MixGraph,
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
    const { ctx, mix, origin, at } = this;
    await this.waitUntil(at + (s.start - origin) / 1e6);
    if (this.stopped) return;
    const fader = createFader(ctx, mix.input(s.trackId), s, origin, at);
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

/** Filters need a moment of earlier sound to settle, or chunk edges would click. */
const PRE_ROLL_SECONDS = 0.1;

/** Renders one stretch of the timeline's audio, as planar stereo samples. */
export async function mixAudio(
  pool: MediaPool,
  project: Project,
  startFrame: number,
  frames: number,
): Promise<Float32Array<ArrayBuffer>> {
  const { sampleRate } = project.settings;
  const lead = Math.min(startFrame, Math.round(PRE_ROLL_SECONDS * sampleRate));
  const ctx = new OfflineAudioContext(2, lead + frames, sampleRate);
  const mix = new MixGraph(ctx, ctx.destination);
  mix.update(project);
  const origin = ((startFrame - lead) / sampleRate) * 1e6;
  const end = origin + ((lead + frames) / sampleRate) * 1e6;
  await Promise.all(
    audioSegments(project)
      .filter((s) => s.start < end && s.end > origin)
      .map(async (s) => {
        const fader = createFader(ctx, mix.input(s.trackId), s, origin, 0);
        const sink = await pool.audioSink(s.assetId);
        const from = (s.sourceStart + Math.max(0, origin - s.start)) / 1e6;
        const to = (s.sourceStart + Math.min(end, s.end) - s.start) / 1e6;
        for await (const w of sink.buffers(from, to)) scheduleBuffer(ctx, fader, s, w, origin, 0);
      }),
  );
  const mixed = await ctx.startRendering();
  const out = new Float32Array(frames * 2);
  out.set(mixed.getChannelData(0).subarray(lead), 0);
  out.set(mixed.getChannelData(1).subarray(lead), frames);
  return out;
}
