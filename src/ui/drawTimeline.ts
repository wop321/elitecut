import { PEAKS_PER_SECOND, getVisuals } from '../engine/assetVisuals';
import { transitionDuration } from '../engine/renderGraph';
import { clipDuration, clipEnd, findAsset, projectDuration } from '../model/ops';
import { isNeutral } from '../model/look';
import type { Clip, Marker, Project, Track, TrackKind, Us } from '../model/types';
import { timecode } from './format';

export const RULER_HEIGHT = 30;
const ROW_HEIGHT: Record<TrackKind, number> = { video: 58, audio: 46, text: 34 };
/** Tall rows give the Audio page room for waveforms. */
export const rowHeight = (t: Track, tall = false) => (tall ? 92 : ROW_HEIGHT[t.kind]);

const COLORS: Record<TrackKind, { fill: string; wave: string; overview: string }> = {
  video: { fill: '#36506e', wave: '#a9c6e6', overview: '#5b84b1' },
  audio: { fill: '#2f5f4b', wave: '#8fd3b2', overview: '#4f9c7c' },
  text: { fill: '#6b4a72', wave: '', overview: '#a274ac' },
};
const FAMILY = '"Open Sans Variable", "Segoe UI", sans-serif';
const FONT = `12px ${FAMILY}`;
const PLAYHEAD = '#c9c9cf';
const SELECTED = '#e5533d';
const MARKER = '#4a90e2';

export interface View {
  width: number;
  /** Scroll offset in pixels. Negative when the start is right of the left edge. */
  scroll: number;
  /** Pixels per second. */
  zoom: number;
  tall?: boolean;
}

export const timeToX = (t: Us, v: View) => (t / 1e6) * v.zoom - v.scroll;
export const xToTime = (x: number, v: View): Us => Math.round(((x + v.scroll) / v.zoom) * 1e6);

export const tracksHeight = (tracks: readonly Track[], tall?: boolean) =>
  tracks.reduce((sum, t) => sum + rowHeight(t, tall), 0);

export function trackAt(tracks: readonly Track[], y: number, tall?: boolean): Track | null {
  let top = 0;
  for (const t of tracks) {
    top += rowHeight(t, tall);
    if (y < top) return y >= 0 ? t : null;
  }
  return null;
}

/** Sizes a canvas for the screen's pixel density and returns a cleared context. */
export function prepare(canvas: HTMLCanvasElement, width: number, height: number) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

function drawPlayhead(ctx: CanvasRenderingContext2D, x: number, height: number) {
  ctx.fillStyle = PLAYHEAD;
  ctx.fillRect(Math.round(x) - 0.5, 0, 1.5, height);
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

function drawTicks(ctx: CanvasRenderingContext2D, v: View, fps: number, labelY: number) {
  const step = STEPS.find((s) => s * v.zoom >= 150) ?? 3600;
  ctx.font = `11px ${FAMILY}`;
  ctx.textBaseline = 'middle';
  for (let i = Math.max(0, Math.floor(v.scroll / v.zoom / step)); ; i++) {
    const x = i * step * v.zoom - v.scroll;
    if (x > v.width) break;
    ctx.fillStyle = '#4c4c55';
    ctx.fillRect(Math.round(x), 0, 1, labelY + 8);
    for (let k = 1; k < 20; k++) {
      const height = k === 10 ? 13 : k % 5 === 0 ? 9 : 6;
      ctx.fillRect(Math.round(x + (k * step * v.zoom) / 20), 0, 1, height);
    }
    ctx.fillStyle = '#8d8d95';
    ctx.fillText(timecode(i * step * 1e6, fps), x + 6, labelY);
  }
}

function drawHandle(ctx: CanvasRenderingContext2D, x: number, height: number) {
  ctx.fillStyle = PLAYHEAD;
  ctx.beginPath();
  ctx.roundRect(x - 8, 0, 16, 9, [2, 2, 0, 0]);
  ctx.moveTo(x - 8, 8);
  ctx.lineTo(x + 8, 8);
  ctx.lineTo(x, 16);
  ctx.fill();
  ctx.fillRect(Math.round(x) - 0.5, 8, 1.5, height);
}

function drawMarkers(ctx: CanvasRenderingContext2D, v: View, markers: readonly Marker[] = []) {
  ctx.fillStyle = MARKER;
  for (const m of markers) {
    const x = timeToX(m.time, v);
    if (x < -8 || x > v.width + 8) continue;
    ctx.beginPath();
    ctx.moveTo(x - 5, 0);
    ctx.lineTo(x + 5, 0);
    ctx.lineTo(x + 5, 8);
    ctx.lineTo(x, 13);
    ctx.lineTo(x - 5, 8);
    ctx.fill();
  }
}

/** Highlights the marked range, if there is one. */
function drawRange(ctx: CanvasRenderingContext2D, v: View, p: Project, height: number) {
  if (p.markIn === undefined && p.markOut === undefined) return;
  const from = Math.max(0, timeToX(p.markIn ?? 0, v));
  const to = Math.min(v.width, timeToX(p.markOut ?? projectDuration(p), v));
  if (to <= from) return;
  ctx.fillStyle = 'rgba(74,144,226,.22)';
  ctx.fillRect(from, 0, to - from, height);
  ctx.fillStyle = MARKER;
  ctx.fillRect(from, 0, 2, height);
  ctx.fillRect(to - 2, 0, 2, height);
}

export function drawRuler(ctx: CanvasRenderingContext2D, v: View, project: Project, playhead: Us) {
  drawRange(ctx, v, project, RULER_HEIGHT);
  drawTicks(ctx, v, project.settings.fps, 21);
  drawMarkers(ctx, v, project.markers);
  drawHandle(ctx, timeToX(playhead, v), RULER_HEIGHT);
}

/** The whole project in one strip, marking the part the main timeline shows. */
export function drawOverview(
  ctx: CanvasRenderingContext2D,
  v: View,
  height: number,
  { project, playhead, selection }: Pick<TracksScene, 'project' | 'playhead' | 'selection'>,
  window: { from: Us; to: Us },
) {
  const from = Math.max(0, timeToX(window.from, v));
  ctx.fillStyle = 'rgba(255,255,255,.05)';
  ctx.fillRect(from, 0, timeToX(window.to, v) - from, height);
  drawRange(ctx, v, project, height);
  drawTicks(ctx, v, project.settings.fps, 14);
  drawMarkers(ctx, v, project.markers);
  const top = 28;
  const row = Math.min(14, (height - top - 4) / project.tracks.length);
  project.tracks.forEach((track, i) => {
    for (const clip of track.clips) {
      const x = timeToX(clip.start, v);
      const w = Math.max(1, (clipDuration(clip) / 1e6) * v.zoom - 1);
      ctx.fillStyle = selection.includes(clip.id) ? SELECTED : COLORS[track.kind].overview;
      ctx.globalAlpha = track.hidden ? 0.4 : 1;
      ctx.fillRect(x, top + i * row, w, row - 2);
    }
  });
  ctx.globalAlpha = 1;
  drawHandle(ctx, timeToX(playhead, v), height);
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  clip: Clip,
  v: View,
  from: number,
  to: number,
  top: number,
  height: number,
) {
  const origin = timeToX(clip.start, v);
  const perPixel = PEAKS_PER_SECOND / v.zoom;
  const offset = (clip.inPoint / 1e6) * PEAKS_PER_SECOND;
  ctx.beginPath();
  for (let x = Math.floor(from); x < to; x++) {
    const a = Math.max(0, Math.floor(offset + (x - origin) * perPixel));
    const b = Math.min(peaks.length, Math.max(a + 1, Math.floor(offset + (x + 1 - origin) * perPixel)));
    let level = 0;
    for (let i = a; i < b; i++) if (peaks[i] > level) level = peaks[i];
    const h = Math.max(1, Math.min(1, level * clip.volume) * height);
    ctx.rect(x, top + height - h, 1, h);
  }
  ctx.fill();
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  p: Project,
  track: Track,
  clip: Clip,
  v: View,
  y: number,
  selected: boolean,
  missing: boolean,
) {
  const x = timeToX(clip.start, v);
  const w = Math.max(2, (clipDuration(clip) / 1e6) * v.zoom - 1);
  const h = rowHeight(track, v.tall) - 5;
  const from = Math.max(0, x);
  const to = Math.min(v.width, x + w);
  const asset = findAsset(p, clip.assetId);
  const visuals = asset && getVisuals(asset.id);
  const color = COLORS[track.kind];

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 4);
  ctx.clip();
  ctx.fillStyle = missing ? '#6d3a33' : color.fill;
  ctx.fillRect(from, y, to - from, h);

  const labelHeight = track.kind === 'text' ? h : 17;
  if (visuals?.thumbs.length && !v.tall) {
    const top = y + labelHeight;
    const th = h - labelHeight;
    const tw = Math.max(12, th * visuals.thumbAspect);
    for (let tx = x + Math.max(0, Math.floor((from - x) / tw)) * tw; tx < to; tx += tw) {
      const source = (clip.inPoint / 1e6 + (tx + tw / 2 - x) / v.zoom) / visuals.thumbInterval;
      const index = Math.max(0, Math.min(visuals.thumbs.length - 1, Math.floor(source)));
      ctx.drawImage(visuals.thumbs[index], tx, top, tw, th);
    }
  }
  if (visuals?.peaks) {
    const wave = track.kind === 'audio' || v.tall ? h - labelHeight - 2 : 12;
    ctx.fillStyle = color.wave;
    ctx.globalAlpha = track.muted ? 0.25 : 0.85;
    drawWave(ctx, visuals.peaks, clip, v, from, to, y + h - wave, wave);
    ctx.globalAlpha = 1;
  }

  const fade = (transitionDuration(clip) / 1e6) * v.zoom;
  if (fade) {
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + fade, y);
    ctx.lineTo(x, y + h);
    ctx.fill();
  }

  for (const k of clip.keyframes ?? []) {
    const kx = timeToX(clip.start + k.time - clip.inPoint, v);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(kx, y + h - 11);
    ctx.lineTo(kx + 5, y + h - 6);
    ctx.lineTo(kx, y + h - 1);
    ctx.lineTo(kx - 5, y + h - 6);
    ctx.fill();
  }

  if (w > 24) {
    ctx.fillStyle = '#fff';
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    const name = clip.text ? clip.text.content.replaceAll('\n', ' ') : (asset?.name ?? '');
    const tags = [clip.effects?.length && 'fx', !isNeutral(clip.grade) && 'color'].filter(Boolean);
    const label = tags.length ? `${name}  [${tags.join(', ')}]` : name;
    ctx.fillText(label, Math.max(x, 0) + 7, y + labelHeight / 2 + 0.5);
  }
  if (selected) {
    ctx.strokeStyle = SELECTED;
    ctx.lineWidth = 4; // half is clipped away
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.stroke();
  }
  ctx.restore();
}

export interface TracksScene {
  project: Project;
  /** The tracks to show, in order. */
  tracks: readonly Track[];
  selection: string[];
  missing: string[];
  playhead: Us;
  /** Time of an active snap, shown as a guide. */
  guide: Us | null;
  drop: { trackId: string | null; time: Us } | null;
}

export function drawTracks(ctx: CanvasRenderingContext2D, v: View, scene: TracksScene) {
  const { project, playhead, guide, drop } = scene;
  const selection = new Set(scene.selection);
  let y = 0;
  for (const track of scene.tracks) {
    const h = rowHeight(track, v.tall);
    ctx.fillStyle = drop?.trackId === track.id ? '#303038' : '#242429';
    ctx.fillRect(0, y, v.width, h - 1);
    if (track.hidden) ctx.globalAlpha = 0.4;
    for (const clip of track.clips) {
      if (timeToX(clipEnd(clip), v) < 0 || timeToX(clip.start, v) > v.width) continue;
      const missing = !!clip.assetId && scene.missing.includes(clip.assetId);
      drawClip(ctx, project, track, clip, v, y + 2, selection.has(clip.id), missing);
    }
    ctx.globalAlpha = 1;
    y += h;
  }
  for (const m of project.markers ?? []) {
    ctx.fillStyle = 'rgba(74,144,226,.5)';
    ctx.fillRect(Math.round(timeToX(m.time, v)), 0, 1, y);
  }
  if (guide !== null) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(timeToX(guide, v)), 0, 1, y);
  }
  if (drop) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(timeToX(drop.time, v)), 0, 2, y);
  }
  drawPlayhead(ctx, timeToX(playhead, v), y);
}
