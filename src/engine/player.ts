import { clipEnd, editPoints, frameDuration, projectDuration, quantize } from '../model/ops';
import type { Project, Us } from '../model/types';
import { editor, useEditor } from '../state/store';
import { AudioPlayback, MixGraph } from './audio';
import { CanvasCompositor, type DrawItem } from './compositor';
import { FrameCache, FrameStream, imageFrame, type Frame } from './frames';
import { MediaPool } from './mediaPool';
import { Monitor } from './monitor';
import { layersAt, type Layer } from './renderGraph';

/** How early to start decoding a clip before the playhead reaches it. */
const WARM_UP: Us = 750_000;

/** Drives the preview canvas: single frames while paused, streams while playing. */
class Player {
  readonly pool = new MediaPool();
  readonly cache = new FrameCache(this.pool);
  private compositor: CanvasCompositor | null = null;
  private audioContext: AudioContext | null = null;
  private monitor: Monitor | null = null;
  private mix: MixGraph | null = null;
  private audio: AudioPlayback | null = null;
  private streams = new Map<string, FrameStream>();
  private images = new Map<string, Frame>();
  private origin: Us = 0;
  private originTime = 0;
  /** Changes on every play or pause, so stale async work can tell. */
  private session = 0;
  /** Called straight after every draw, while the canvas can still be read. */
  private drawn = new Set<(canvas: HTMLCanvasElement) => void>();
  private dirty = false;
  private rendering = false;

  constructor() {
    useEditor.subscribe((s, prev) => {
      if (s.muted !== prev.muted) this.monitor?.mute(s.muted);
      if (s.previewScale !== prev.previewScale || s.bypass !== prev.bypass) this.invalidate();
      if (s.project === prev.project) return;
      this.updateMix(0.02);
      if (!s.playing) this.invalidate();
      else if (timingKey(s.project) !== timingKey(prev.project)) void this.play();
    });
  }

  /** Puts the preview canvas in a page. One canvas is shared, as each needs a GPU context. */
  attach(host: HTMLElement) {
    if (!this.compositor) {
      const canvas = document.createElement('canvas');
      canvas.className = 'block h-full w-full';
      this.compositor = new CanvasCompositor(canvas, () => this.invalidate());
    }
    host.prepend(this.compositor.canvas as HTMLCanvasElement);
    this.invalidate();
  }

  /** The current frame at full resolution, as a PNG. */
  async grabStill(): Promise<Blob | null> {
    this.pause();
    const { previewScale } = editor();
    const blob = new Promise<Blob | null>((resolve) => {
      const off = this.onDraw((canvas) => {
        if (canvas.width !== editor().project.settings.width) return;
        off();
        canvas.toBlob(resolve, 'image/png');
      });
    });
    editor().set({ previewScale: 1 });
    this.invalidate();
    const result = await blob;
    editor().set({ previewScale });
    return result;
  }

  onDraw(fn: (canvas: HTMLCanvasElement) => void) {
    this.drawn.add(fn);
    return () => void this.drawn.delete(fn);
  }

  private updateMix(glide: number) {
    const { project } = editor();
    if (!this.mix || !this.monitor) return;
    this.mix.update(project, glide);
    for (const t of project.tracks) {
      if (t.kind !== 'text') this.monitor.watch(t.id, this.mix.output(t.id));
    }
  }

  boundsOf = (clipId: string) => this.compositor?.bounds.get(clipId);

  forget(assetId: string) {
    this.pool.remove(assetId);
    this.cache.removeAsset(assetId);
    this.images.delete(assetId);
  }

  // --- Paused ---

  /** Redraws the current frame. Requests made while busy collapse into one. */
  invalidate() {
    this.dirty = true;
    if (!this.rendering) void this.renderStill();
  }

  private async renderStill() {
    this.rendering = true;
    while (this.dirty && !editor().playing) {
      this.dirty = false;
      const { project, playhead } = editor();
      const items = await Promise.all(
        layersAt(project, playhead).map(async (layer) => ({
          layer,
          frame: await this.still(layer, project.settings.fps).catch((e) => {
            console.error('Could not decode frame', e);
            return null;
          }),
        })),
      );
      if (!editor().playing) this.draw(project, items);
    }
    this.rendering = false;
  }

  private async still(layer: Layer, fps: number): Promise<Frame | null> {
    const { asset } = layer;
    if (!asset || !this.pool.has(asset.id)) return null;
    return asset.kind === 'image'
      ? this.image(asset.id)
      : this.cache.get(asset.id, layer.sourceTime, fps);
  }

  private async image(assetId: string): Promise<Frame> {
    const frame = await imageFrame(this.pool, assetId);
    this.images.set(assetId, frame);
    return frame;
  }

  private draw(project: Project, items: DrawItem[]) {
    const { compositor } = this;
    if (!compositor) return;
    const { previewScale, bypass } = editor();
    const { width, height } = project.settings;
    compositor.bypass = bypass;
    compositor.resize(Math.round(width * previewScale), Math.round(height * previewScale));
    compositor.draw(items);
    for (const fn of this.drawn) fn(compositor.canvas as HTMLCanvasElement);
  }

  seek(time: Us) {
    const { project, playing, playhead } = editor();
    const t = Math.max(0, quantize(time, project.settings.fps));
    if (t === playhead) return;
    editor().set({ playhead: t });
    if (playing) void this.play();
    else this.invalidate();
  }

  toEnd() {
    const { project } = editor();
    this.seek(projectDuration(project) - frameDuration(project.settings));
  }

  /** Jumps to the next (1) or previous (-1) cut. */
  toEdit(direction: 1 | -1) {
    const { project, playhead } = editor();
    const points = editPoints(project);
    const half = frameDuration(project.settings) / 2;
    const target =
      direction > 0
        ? points.find((p) => p > playhead + half)
        : points.findLast((p) => p < playhead - half);
    if (target !== undefined) this.seek(target);
  }

  /** Peaks of the whole mix, or of one track. */
  levels = (trackId?: string) =>
    (editor().playing ? this.monitor?.levels(trackId) : undefined) ?? [-120, -120];

  step(frames: number) {
    this.pause();
    this.seek(editor().playhead + frames * frameDuration(editor().project.settings));
  }

  // --- Playing ---

  toggle() {
    if (editor().playing) this.pause();
    else void this.play();
  }

  async play() {
    const { project } = editor();
    const duration = projectDuration(project);
    if (!duration) return;
    this.halt();
    const session = this.session;
    let { playhead } = editor();
    if (playhead >= duration - frameDuration(project.settings)) playhead = 0;
    editor().set({ playing: true, playhead });

    const ctx = (this.audioContext ??= new AudioContext({ latencyHint: 'interactive' }));
    this.monitor ??= new Monitor(ctx);
    this.monitor.mute(editor().muted);
    this.mix ??= new MixGraph(ctx, this.monitor.input);
    this.updateMix(0);
    if (ctx.state === 'suspended') await ctx.resume();
    // Have the first frames ready before the clock starts.
    await Promise.all(
      layersAt(project, playhead).map((l) =>
        l.asset?.kind === 'video' ? this.stream(l)?.frameAt(l.sourceTime) : undefined,
      ),
    );
    if (session !== this.session) return;

    this.origin = playhead;
    this.originTime = ctx.currentTime + 0.05;
    this.audio = new AudioPlayback(ctx, this.mix, this.pool, project, playhead, this.originTime);
    const tick = () => {
      if (session !== this.session) return;
      this.tick();
      requestAnimationFrame(tick);
    };
    tick();
  }

  pause() {
    if (!editor().playing) return;
    this.halt();
    const { project, playhead } = editor();
    editor().set({ playing: false, playhead: quantize(playhead, project.settings.fps) });
    this.invalidate();
  }

  private halt() {
    this.session++;
    this.audio?.stop();
    this.audio = null;
    for (const s of this.streams.values()) s.close();
    this.streams.clear();
  }

  private stream(layer: Layer): FrameStream | undefined {
    const { clip, asset, sourceTime } = layer;
    let stream = this.streams.get(clip.id);
    if (!stream && asset && this.pool.has(asset.id)) {
      stream = new FrameStream(this.pool, asset.id, sourceTime);
      this.streams.set(clip.id, stream);
    }
    return stream;
  }

  private tick() {
    const ctx = this.audioContext!;
    const { project } = editor();
    const elapsed = ctx.currentTime - (ctx.outputLatency || 0) - this.originTime;
    const t = this.origin + Math.max(0, Math.round(elapsed * 1e6));
    const { loop } = editor();
    const from = (loop && project.markIn) || 0;
    const duration = Math.min(projectDuration(project), (loop && project.markOut) || Infinity);
    if (t >= duration) {
      if (loop) {
        editor().set({ playhead: from });
        void this.play();
        return;
      }
      editor().set({ playhead: Math.max(0, duration - frameDuration(project.settings)) });
      this.pause();
      return;
    }
    editor().set({ playhead: t });

    const layers = layersAt(project, t);
    const active = new Set(layers.map((l) => l.clip.id));
    let ready = true;
    const items = layers.map((layer): DrawItem => {
      const { asset } = layer;
      if (!asset || !this.pool.has(asset.id)) return { layer };
      if (asset.kind === 'image') {
        const frame = this.images.get(asset.id);
        if (!frame) {
          ready = false;
          this.image(asset.id).catch(() => {});
        }
        return { layer, frame };
      }
      const stream = this.stream(layer)!;
      const frame = stream.peek(layer.sourceTime);
      if (!frame && !stream.ended) ready = false;
      return { layer, frame };
    });

    for (const l of layersAt(project, t + WARM_UP)) {
      if (l.asset?.kind !== 'video' || l.clip.start <= t || active.has(l.clip.id)) continue;
      active.add(l.clip.id);
      this.stream({ ...l, sourceTime: l.clip.inPoint });
    }
    for (const [id, stream] of this.streams) {
      const clip = project.tracks.flatMap((track) => track.clips).find((c) => c.id === id);
      if (!active.has(id) && (!clip || clipEnd(clip) <= t || clip.start > t + WARM_UP)) {
        stream.close();
        this.streams.delete(id);
      }
    }
    // Holding the previous picture beats flashing black while a decoder starts.
    if (ready) this.draw(project, items);
  }
}

/** Everything that makes running decoders and scheduled audio out of date. */
const timingKey = (p: Project) =>
  JSON.stringify(
    p.tracks.map((t) => [
      t.muted,
      t.solo,
      t.clips.map((c) => [c.id, c.start, c.inPoint, c.outPoint, c.volume, c.transitionIn]),
    ]),
  );

export const player = new Player();
