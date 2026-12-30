import { PEAKS_PER_SECOND, getVisuals } from '../engine/assetVisuals';
import { transitionDuration } from '../engine/renderGraph';
import { clipDuration, clipEnd, findAsset, projectDuration } from '../model/ops';
import { isNeutral } from '../model/look';
import type { Clip, Grade, Marker, Project, Track, TrackKind, TransitionType, Us } from '../model/types';
import { timecode } from './format';

export const RULER_HEIGHT = 40;
/** How big rows are: the Cut page, the Edit page, small ones for Deliver, or the sound rows of Fairlight. */
export type Rows = 'cut' | 'edit' | 'sound' | 'small';
const ROW_HEIGHT: Record<Rows, Record<TrackKind, number>> = {
  cut: { video: 80, audio: 48, text: 30 },
  edit: { video: 104, audio: 74, text: 40 },
  small: { video: 50, audio: 42, text: 30 },
  sound: { video: 60, audio: 60, text: 60 },
};
export const rowHeight = (t: Track, rows: Rows = 'edit') => ROW_HEIGHT[rows][t.kind];

interface Colors {
  /** Track edge, badge and overview strip. */
  edge: string;
  body: string;
  bar: string;
  wave: string;
}

export const TRACK_COLORS: Record<TrackKind, Colors> = {
  video: { edge: '#4275a0', body: '#365f83', bar: '#4275a0', wave: '#dbe7f1' },
  audio: { edge: '#46915f', body: '#46915f', bar: '#46915f', wave: '#d6e8dc' },
  text: { edge: '#a89f86', body: '#a89f86', bar: '#a89f86', wave: '' },
};
const FAMILY = '"Open Sans Variable", "Segoe UI", sans-serif';
const ACCENT = '#e5483d';
const PLAYHEAD = '#e5483d';
const MARKER = '#2e8ae6';
const LANE = '#27282d';
const NAME_BAR = 21;

export interface View {
  width: number;
  /** Scroll offset in pixels. Negative when the start is right of the left edge. */
  scroll: number;
  /** Pixels per second. */
  zoom: number;
  rows?: Rows;
}

export const timeToX = (t: Us, v: View) => (t / 1e6) * v.zoom - v.scroll;
export const xToTime = (x: number, v: View): Us => Math.round(((x + v.scroll) / v.zoom) * 1e6);

/** The picture tracks, then everything else. Each part has its own half of the timeline. */
export const splitTracks = (tracks: readonly Track[]): [Track[], Track[]] => [
  tracks.filter((t) => t.kind === 'video'),
  tracks.filter((t) => t.kind !== 'video'),
];

export const tracksHeight = (tracks: readonly Track[], rows?: Rows) =>
  tracks.reduce((sum, t) => sum + rowHeight(t, rows), 0);

export function trackAt(tracks: readonly Track[], y: number, rows?: Rows): Track | null {
  let top = 0;
  for (const t of tracks) {
    top += rowHeight(t, rows);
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
  // Clear whole pixels, as a part-covered last row would keep traces of old frames.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function drawPlayhead(ctx: CanvasRenderingContext2D, x: number, from: number, to: number) {
  ctx.fillStyle = PLAYHEAD;
  ctx.fillRect(Math.round(x) - 1, from, 2, to - from);
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

const tickStep = (v: View) => STEPS.find((s) => s * v.zoom >= 110) ?? 3600;

/** Calls `fn` with the x of each labelled tick in view. */
function eachTick(v: View, fn: (x: number, seconds: number) => void) {
  const step = tickStep(v);
  for (let i = Math.max(0, Math.floor(v.scroll / v.zoom / step)); ; i++) {
    const x = Math.round(i * step * v.zoom - v.scroll);
    if (x > v.width) return;
    fn(x, i * step);
  }
}

/** Ticks hang from the top edge, with the timecode below them. */
function drawTicks(ctx: CanvasRenderingContext2D, v: View, fps: number, height: number) {
  const gap = (tickStep(v) * v.zoom) / 20;
  ctx.font = `11px ${FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#54555b';
  eachTick(v, (x) => {
    ctx.fillRect(x, 2, 1, height - 2);
    for (let k = 1; k < 20; k++) ctx.fillRect(Math.round(x + k * gap), 2, 1, k === 10 ? 13 : 8);
  });
  ctx.fillStyle = '#94959a';
  eachTick(v, (x, seconds) => ctx.fillText(timecode(seconds * 1e6, fps), x + 5, Math.min(height - 9, 21)));
}

function drawHandle(ctx: CanvasRenderingContext2D, x: number, height: number) {
  const mid = Math.round(x);
  drawPlayhead(ctx, x, 8, height);
  ctx.fillStyle = PLAYHEAD;
  ctx.beginPath();
  ctx.moveTo(mid - 7, 1);
  ctx.lineTo(mid + 7, 1);
  ctx.lineTo(mid + 7, 7);
  ctx.lineTo(mid, 14);
  ctx.lineTo(mid - 7, 7);
  ctx.closePath();
  ctx.fill();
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
  ctx.fillStyle = 'rgba(90,155,230,.16)';
  ctx.fillRect(from, 0, to - from, height);
  ctx.fillStyle = MARKER;
  ctx.fillRect(from, 0, 2, height);
  ctx.fillRect(to - 2, 0, 2, height);
}

export function drawRuler(ctx: CanvasRenderingContext2D, v: View, project: Project, playhead: Us) {
  drawRange(ctx, v, project, RULER_HEIGHT);
  drawTicks(ctx, v, project.settings.fps, RULER_HEIGHT);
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
  ctx.fillStyle = 'rgba(255,255,255,.07)';
  ctx.fillRect(from, 0, timeToX(window.to, v) - from, height);
  drawRange(ctx, v, project, height);
  drawTicks(ctx, v, project.settings.fps, 22);
  drawMarkers(ctx, v, project.markers);
  // Only tracks with clips get a row, so the bars stay as tall as possible.
  const used = splitTracks(project.tracks).flat().filter((t) => t.clips.length);
  const top = 30;
  const space = height - top - 5;
  const row = Math.min(22, space / used.length);
  const first = top + (space - row * used.length) / 2;
  const gap = row > 8 ? 3 : 1;
  used.forEach((track, i) => {
    ctx.globalAlpha = track.hidden ? 0.4 : 1;
    for (const clip of track.clips) {
      const x = timeToX(clip.start, v);
      const w = Math.max(1, (clipDuration(clip) / 1e6) * v.zoom - 1.5);
      const h = row - gap;
      ctx.beginPath();
      ctx.roundRect(x, first + i * row, w, h, Math.min(4, w / 3, h / 3));
      ctx.fillStyle = selection.includes(clip.id) ? ACCENT : TRACK_COLORS[track.kind].edge;
      ctx.fill();
    }
  });
  ctx.globalAlpha = 1;
  drawHandle(ctx, timeToX(playhead, v), height);
}

/**
 * Heights follow the square root of the level, so quiet sound still shows.
 * `centred` mirrors the wave around the middle of its box; otherwise it stands on the bottom.
 */
function drawWave(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  clip: Clip,
  v: View,
  from: number,
  to: number,
  top: number,
  height: number,
  centred: boolean,
) {
  const origin = timeToX(clip.start, v);
  const perPixel = PEAKS_PER_SECOND / v.zoom;
  const offset = (clip.inPoint / 1e6) * PEAKS_PER_SECOND;
  const room = centred ? height / 2 : height;
  const base = top + room;
  const first = Math.floor(from);
  const levels: number[] = [];
  for (let x = first; x < to; x++) {
    const a = Math.max(0, Math.floor(offset + (x - origin) * perPixel));
    const b = Math.min(peaks.length, Math.max(a + 1, Math.floor(offset + (x + 1 - origin) * perPixel)));
    let level = 0;
    for (let i = a; i < b; i++) if (peaks[i] > level) level = peaks[i];
    levels.push(Math.max(0.5, Math.sqrt(Math.min(1, level * clip.volume)) * room));
  }
  ctx.beginPath();
  ctx.moveTo(first, base);
  levels.forEach((h, i) => ctx.lineTo(first + i, base - h));
  ctx.lineTo(first + levels.length, base);
  if (centred) for (let i = levels.length - 1; i >= 0; i--) ctx.lineTo(first + i, base + levels[i]);
  ctx.fill();
}

/** The part of a clip its transition covers, marked with the kind of change. */
function drawTransition(ctx: CanvasRenderingContext2D, type: TransitionType, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = 'rgba(16,16,19,.72)';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,.26)';
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (type === 'wipe') {
    ctx.rect(x, y, w / 2, h);
  } else if (type === 'dip') {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x + w, y);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
  }
  ctx.fill();
  ctx.beginPath();
  if (type === 'wipe') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
  } else {
    ctx.moveTo(x, y);
    if (type === 'dip') ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x + w, type === 'dip' ? y : y + h);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillRect(x + w - 1, y, 1, h);
}

function drawKey(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - 4.5);
  ctx.lineTo(x + 4.5, y);
  ctx.lineTo(x, y + 4.5);
  ctx.lineTo(x - 4.5, y);
  ctx.closePath();
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = 'rgba(0,0,0,.8)';
  ctx.lineWidth = 1;
  ctx.fill();
  ctx.stroke();
}

/** Comparing a grade is slow and grades never change in place, so remember the answer. */
const graded = new WeakMap<Grade, boolean>();
function isGraded(grade?: Grade): boolean {
  if (!grade) return false;
  let known = graded.get(grade);
  if (known === undefined) graded.set(grade, (known = !isNeutral(grade)));
  return known;
}

/** Marks for a grade and effects, right-aligned at `right`. Returns the space they took. */
function drawBadges(ctx: CanvasRenderingContext2D, clip: Clip, right: number, middle: number): number {
  let x = right;
  if (clip.effects?.length) {
    x -= 16;
    ctx.globalAlpha *= clip.effects.some((e) => e.enabled) ? 1 : 0.45;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(x, middle - 5, 14, 10);
    ctx.fillStyle = '#fff';
    ctx.font = `600 9px ${FAMILY}`;
    ctx.fillText('fx', x + 3, middle + 0.5);
  }
  if (isGraded(clip.grade)) {
    x -= 19;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(x, middle - 5, 17, 10);
    ['#ff6b5e', '#5fd06f', '#6aa5ff'].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(x + 2 + i * 4.5, middle - 3, 4, 6);
    });
  }
  return right - x;
}

interface ClipLook {
  selected: boolean;
  missing: boolean;
  /** Muted, or left out by a solo elsewhere. */
  silent: boolean;
}

const CLIP_RADIUS = 3;

/** A clip: its picture or sound, with its name and length in a strip along the bottom. */
function drawClip(
  ctx: CanvasRenderingContext2D,
  p: Project,
  track: Track,
  clip: Clip,
  v: View,
  y: number,
  { selected, missing, silent }: ClipLook,
) {
  // Whole pixels keep the edges crisp.
  const x = Math.round(timeToX(clip.start, v));
  const w = Math.max(2, Math.round(timeToX(clipEnd(clip), v)) - x - 1);
  const sound = v.rows === 'sound';
  const h = rowHeight(track, v.rows) - 3;
  const from = Math.max(0, x);
  const to = Math.min(v.width, x + w);
  const asset = findAsset(p, clip.assetId);
  const visuals = asset && getVisuals(asset.id);
  const color = TRACK_COLORS[sound ? 'audio' : track.kind];
  const text = track.kind === 'text';
  const cut = v.rows === 'cut';
  const film = track.kind === 'video' && !sound;
  const bar = text ? h : cut ? 15 : v.rows === 'small' ? 19 : NAME_BAR;
  const alpha = ctx.globalAlpha;
  // Very short clips keep a shape instead of turning into dots.
  const radius = Math.min(CLIP_RADIUS, w / 3);
  const outline = (inset: number) => {
    ctx.beginPath();
    ctx.roundRect(x + inset, y + inset, Math.max(1, w - 2 * inset), h - 2 * inset, Math.max(0, radius - inset));
  };

  ctx.save();
  outline(0);
  ctx.clip();
  ctx.fillStyle = missing ? '#7d3b34' : color.body;
  ctx.fillRect(from, y, to - from, h);

  const room = h - bar;
  if (visuals?.thumbs.length && film) {
    const tw = Math.max(12, room * visuals.thumbAspect);
    for (let tx = x + Math.max(0, Math.floor((from - x) / tw)) * tw; tx < to; tx += tw) {
      const source = (clip.inPoint / 1e6 + (tx + tw / 2 - x) / v.zoom) / visuals.thumbInterval;
      const index = Math.max(0, Math.min(visuals.thumbs.length - 1, Math.floor(source)));
      ctx.drawImage(visuals.thumbs[index], tx, y, tw, room);
    }
  }
  ctx.fillStyle = missing ? '#7d3b34' : sound ? '#234932' : color.bar;
  if (!text) ctx.fillRect(from, y + room, to - from, bar);
  if (visuals?.peaks) {
    ctx.fillStyle = silent ? '#b9babd' : color.wave;
    ctx.globalAlpha = alpha * (silent ? 0.35 : 0.95);
    // Below the picture on the Cut page, over its lower edge on the Edit page.
    if (film && cut) drawWave(ctx, visuals.peaks, clip, v, from, to, y + room + 2, bar - 2, false);
    else if (film) {
      ctx.globalAlpha = alpha * (silent ? 0.25 : 0.7);
      drawWave(ctx, visuals.peaks, clip, v, from, to, y + room - 12, 12, false);
    } else drawWave(ctx, visuals.peaks, clip, v, from, to, y + 4, room - 6, true);
    ctx.globalAlpha = alpha;
  }

  const fade = (transitionDuration(clip) / 1e6) * v.zoom;
  if (fade && !sound) drawTransition(ctx, clip.transitionIn!.type, x, y, fade, text ? h : room);

  if (w > 26) {
    const middle = y + h - (text ? h : bar) / 2 + 0.5;
    ctx.textBaseline = 'middle';
    const marks = w > 70 && !sound ? drawBadges(ctx, clip, to - 3, cut && film ? y + 9 : middle) : 0;
    ctx.globalAlpha = alpha;
    ctx.font = `11px ${FAMILY}`;
    const length = timecode(clipDuration(clip), p.settings.fps).replace(/^00:(00:)?/, '');
    const name = clip.text ? clip.text.content.replaceAll('\n', ' ') : (asset?.name ?? '');
    if (film && cut) {
      ctx.fillStyle = 'rgba(0,0,0,.8)';
      ctx.fillRect(from + 2, y + h - 14, ctx.measureText(length).width + 6, 13);
      ctx.fillStyle = '#fff';
      ctx.fillText(missing ? 'File missing' : length, from + 5, y + h - 7);
    } else {
      ctx.beginPath();
      ctx.rect(from, y, to - from - marks - 4, h);
      ctx.clip();
      ctx.fillStyle = text ? '#25231d' : '#fff';
      ctx.fillText(
        missing ? `${name} (file missing)` : `${name}  ${length}`,
        from + (text && x >= 0 ? Math.min(fade, w - 20) : 0) + 6,
        middle,
      );
    }
  }
  ctx.restore();

  if (!sound) {
    for (const k of clip.keyframes ?? []) {
      const kx = timeToX(clip.start + k.time - clip.inPoint, v);
      if (kx >= x - 1 && kx <= x + w + 1 && kx > -6 && kx < v.width + 6) drawKey(ctx, kx, y + room - 6);
    }
  }

  ctx.strokeStyle = 'rgba(0,0,0,.45)';
  ctx.lineWidth = 1;
  outline(0.5);
  ctx.stroke();
  if (selected) {
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    outline(1);
    ctx.stroke();
  }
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

/** Rows begin at `top`. The playhead and other lines run the full height. */
export function drawTracks(ctx: CanvasRenderingContext2D, v: View, scene: TracksScene, top: number, height: number) {
  const { project, playhead, guide, drop } = scene;
  const selection = new Set(scene.selection);
  const solo = project.tracks.some((t) => t.solo);
  const ticks: number[] = [];
  eachTick(v, (x) => ticks.push(x));
  let y = top;
  for (const track of scene.tracks) {
    const h = rowHeight(track, v.rows);
    ctx.fillStyle = drop?.trackId === track.id ? '#35363c' : LANE;
    ctx.fillRect(0, y, v.width, h - 1);
    ctx.fillStyle = '#1d1e21';
    ctx.fillRect(0, y + h - 1, v.width, 1);
    for (const x of ticks) ctx.fillRect(x, y, 1, h - 1);
    if (track.hidden) ctx.globalAlpha = 0.3;
    const silent = track.muted || (solo && !track.solo);
    for (const clip of track.clips) {
      if (timeToX(clipEnd(clip), v) < 0 || timeToX(clip.start, v) > v.width) continue;
      const missing = !!clip.assetId && scene.missing.includes(clip.assetId);
      drawClip(ctx, project, track, clip, v, y + 1, { selected: selection.has(clip.id), missing, silent });
    }
    ctx.globalAlpha = 1;
    y += h;
  }
  for (const m of project.markers ?? []) {
    ctx.fillStyle = 'rgba(90,155,230,.6)';
    ctx.fillRect(Math.round(timeToX(m.time, v)), 0, 1, height);
  }
  if (guide !== null) {
    const x = Math.round(timeToX(guide, v)) + 0.5;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (drop) {
    ctx.fillStyle = ACCENT;
    ctx.fillRect(Math.round(timeToX(drop.time, v)), 0, 2, height);
  }
  drawPlayhead(ctx, timeToX(playhead, v), 0, height);
}
