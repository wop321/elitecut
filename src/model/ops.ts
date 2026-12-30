import { transformAt } from './look';
import {
  SECOND,
  type Asset,
  type Clip,
  type Project,
  type Settings,
  type TextMotion,
  type TextStyle,
  type Track,
  type TrackKind,
  type Transform,
  type Us,
} from './types';

export const newId = () => crypto.randomUUID();

export const STILL_DURATION = 4 * SECOND;

export const clipDuration = (c: Clip): Us => c.outPoint - c.inPoint;
export const clipEnd = (c: Clip): Us => c.start + clipDuration(c);
export const frameDuration = (s: Settings): Us => Math.round(SECOND / s.fps);
export const frameTime = (index: number, fps: number): Us => Math.round((index * SECOND) / fps);
export const toFrame = (t: Us, fps: number): number => Math.round((t * fps) / SECOND);
export const quantize = (t: Us, fps: number): Us => frameTime(toFrame(t, fps), fps);

export function projectDuration(p: Project): Us {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c));
  return end;
}

export function createTrack(kind: TrackKind, name: string): Track {
  return { id: newId(), kind, name, muted: false, hidden: false, clips: [] };
}

export function createProject(): Project {
  return {
    settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 },
    assets: [],
    tracks: [
      createTrack('text', 'Text 1'),
      createTrack('video', 'Video 2'),
      createTrack('video', 'Video 1'),
      createTrack('audio', 'Audio 1'),
    ],
  };
}

export function findClip(p: Project, id: string): { clip: Clip; track: Track } | null {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { clip, track };
  }
  return null;
}

export const findAsset = (p: Project, id?: string): Asset | undefined =>
  id === undefined ? undefined : p.assets.find((a) => a.id === id);

const byStart = (a: Clip, b: Clip) => a.start - b.start;

function mapTracks(p: Project, fn: (t: Track) => Track): Project {
  return { ...p, tracks: p.tracks.map(fn) };
}

export function updateClips(p: Project, ids: readonly string[], fn: (c: Clip) => Clip): Project {
  const set = new Set(ids);
  return mapTracks(p, (t) =>
    t.clips.some((c) => set.has(c.id))
      ? { ...t, clips: t.clips.map((c) => (set.has(c.id) ? fn(c) : c)) }
      : t,
  );
}

export function updateTrack(p: Project, id: string, patch: Partial<Track>): Project {
  return mapTracks(p, (t) => (t.id === id ? { ...t, ...patch } : t));
}

/** Adds a track above the existing tracks of its kind. */
export function addTrack(p: Project, kind: TrackKind): Project {
  const label = kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Text';
  const count = p.tracks.filter((t) => t.kind === kind).length;
  const track = createTrack(kind, `${label} ${count + 1}`);
  const tracks = [...p.tracks];
  const at = tracks.findIndex((t) => t.kind === kind);
  if (kind === 'audio') tracks.push(track);
  else tracks.splice(at < 0 ? 0 : at, 0, track);
  return { ...p, tracks };
}

export function removeTrack(p: Project, id: string): Project {
  return { ...p, tracks: p.tracks.filter((t) => t.id !== id) };
}

const overlaps = (aStart: Us, aEnd: Us, bStart: Us, bEnd: Us) => aStart < bEnd && bStart < aEnd;

/**
 * Places clips on tracks, shifted by `delta`. If that would overlap clips already
 * there, uses the nearest shift that makes everything fit.
 */
function place(p: Project, items: { clip: Clip; trackId: string }[], delta: Us): Project {
  const fits = (d: Us) =>
    items.every(({ clip, trackId }) => {
      const start = clip.start + d;
      if (start < 0) return false;
      const end = start + clipDuration(clip);
      const track = p.tracks.find((t) => t.id === trackId)!;
      return track.clips.every((c) => !overlaps(start, end, c.start, clipEnd(c)));
    });

  let best = delta;
  if (!fits(delta)) {
    const candidates: Us[] = [];
    for (const { clip, trackId } of items) {
      candidates.push(-clip.start);
      for (const c of p.tracks.find((t) => t.id === trackId)!.clips) {
        candidates.push(clipEnd(c) - clip.start, c.start - clipEnd(clip));
      }
    }
    candidates.sort((a, b) => Math.abs(a - delta) - Math.abs(b - delta));
    // The spot after the last obstacle always fits, so this always finds one.
    best = candidates.find(fits)!;
  }

  return mapTracks(p, (t) => {
    const added = items.filter((i) => i.trackId === t.id);
    if (!added.length) return t;
    const clips = [...t.clips, ...added.map((i) => ({ ...i.clip, start: i.clip.start + best }))];
    return { ...t, clips: clips.sort(byStart) };
  });
}

export function deleteClips(p: Project, ids: readonly string[]): Project {
  const set = new Set(ids);
  return mapTracks(p, (t) =>
    t.clips.some((c) => set.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !set.has(c.id)) } : t,
  );
}

/** Deletes clips and closes the gaps they leave on their own tracks. */
export function rippleDelete(p: Project, ids: readonly string[]): Project {
  const set = new Set(ids);
  return mapTracks(p, (t) => {
    let shift = 0;
    const clips: Clip[] = [];
    for (const c of t.clips) {
      if (set.has(c.id)) shift += clipDuration(c);
      else clips.push(shift ? { ...c, start: c.start - shift } : c);
    }
    return shift ? { ...t, clips } : t;
  });
}

export function removeAsset(p: Project, assetId: string): Project {
  return {
    ...mapTracks(p, (t) => ({ ...t, clips: t.clips.filter((c) => c.assetId !== assetId) })),
    assets: p.assets.filter((a) => a.id !== assetId),
  };
}

/**
 * Moves clips together. `trackId` retargets a single clip and is ignored when
 * the track is of another kind.
 */
export function moveClips(p: Project, ids: readonly string[], delta: Us, trackId?: string): Project {
  const items = ids.flatMap((id) => {
    const found = findClip(p, id);
    return found ? [{ clip: found.clip, trackId: found.track.id, kind: found.track.kind }] : [];
  });
  if (!items.length) return p;
  const target = p.tracks.find((t) => t.id === trackId);
  if (target && items.length === 1 && target.kind === items[0].kind) items[0].trackId = target.id;
  return place(deleteClips(p, ids), items, delta);
}

/** Stills have no source clock of their own, so their keyframes move with the start. */
const shiftKeys = (c: Clip, by: Us): Partial<Clip> =>
  c.keyframes ? { keyframes: c.keyframes.map((k) => ({ ...k, time: k.time + by })) } : {};

/** The clip's transform at timeline time `t`. */
export const clipTransform = (c: Clip, t: Us): Transform =>
  transformAt(c.transform, c.keyframes, c.inPoint + t - c.start);

/** Changes a clip's transform. A clip with keyframes gets one at `t`. */
export function setTransform(c: Clip, t: Us, patch: Partial<Transform>): Clip {
  if (!c.keyframes?.length) return { ...c, transform: { ...c.transform, ...patch } };
  return addKeyframe(c, t, { ...clipTransform(c, t), ...patch });
}

export function addKeyframe(c: Clip, t: Us, transform = clipTransform(c, t)): Clip {
  const time = c.inPoint + t - c.start;
  const others = (c.keyframes ?? []).filter((k) => Math.abs(k.time - time) > 1000);
  return { ...c, keyframes: [...others, { time, transform }].sort((a, b) => a.time - b.time) };
}

export function removeKeyframe(c: Clip, t: Us): Clip {
  const time = c.inPoint + t - c.start;
  const keyframes = (c.keyframes ?? []).filter((k) => Math.abs(k.time - time) > 1000);
  // Without keyframes the clip keeps the look it had here.
  return keyframes.length
    ? { ...c, keyframes }
    : { ...c, keyframes: undefined, transform: clipTransform(c, t) };
}

/** Moves one edge of a clip to timeline time `t`, within its source and neighbours. */
export function trimClip(p: Project, id: string, edge: 'start' | 'end', t: Us): Project {
  const found = findClip(p, id);
  if (!found) return p;
  const { clip, track } = found;
  const asset = findAsset(p, clip.assetId);
  const timed = !!asset && asset.kind !== 'image';
  const index = track.clips.indexOf(clip);
  const min = frameDuration(p.settings);

  if (edge === 'start') {
    const prev = track.clips[index - 1];
    let lo = prev ? clipEnd(prev) : 0;
    if (timed) lo = Math.max(lo, clip.start - clip.inPoint);
    const start = Math.max(lo, Math.min(t, clipEnd(clip) - min));
    const d = start - clip.start;
    return updateClips(p, [id], (c) =>
      timed
        ? { ...c, start, inPoint: c.inPoint + d }
        : { ...c, start, outPoint: c.outPoint - d, ...shiftKeys(c, -d) },
    );
  }
  const next = track.clips[index + 1];
  let hi = next ? next.start : Infinity;
  if (timed) hi = Math.min(hi, clip.start + asset.duration - clip.inPoint);
  const end = Math.min(hi, Math.max(t, clip.start + min));
  return updateClips(p, [id], (c) => ({ ...c, outPoint: c.inPoint + end - c.start }));
}

/** Splits at `t`: the given clips, or every clip under `t` when none are given. */
export function splitClips(p: Project, t: Us, ids: readonly string[] = []): Project {
  const set = new Set(ids);
  return mapTracks(p, (track) => {
    const hit = track.clips.find(
      (c) => c.start < t && t < clipEnd(c) && (set.size === 0 || set.has(c.id)),
    );
    if (!hit) return track;
    const timed = findAsset(p, hit.assetId)?.duration;
    const head = t - hit.start;
    const { text } = hit;
    const motion = text?.motion;
    const part = (change: Partial<TextMotion>) => motion && { text: { ...text, motion: { ...motion, ...change } } };
    // The animation plays on over the cut: in on the left, out on the right.
    const left: Clip = { ...hit, outPoint: hit.inPoint + head, ...part({ out: false }) };
    const right: Clip = {
      ...hit,
      id: newId(),
      start: t,
      inPoint: timed ? hit.inPoint + head : 0,
      outPoint: timed ? hit.outPoint : clipDuration(hit) - head,
      transitionIn: undefined,
      ...(timed ? {} : shiftKeys(hit, -head)),
      ...part({ in: !!motion?.synced && motion.in, sync: motion?.sync?.map((s) => s - head / SECOND) }),
    };
    return { ...track, clips: track.clips.flatMap((c) => (c === hit ? [left, right] : [c])) };
  });
}

/** Nearest snap point within `threshold`, or null. */
export function snap(t: Us, points: readonly Us[], threshold: Us): Us | null {
  let best: Us | null = null;
  let distance = threshold;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= distance) {
      best = p;
      distance = d;
    }
  }
  return best;
}

export function snapPoints(p: Project, exclude: readonly string[], playhead: Us): Us[] {
  const set = new Set(exclude);
  const points = [0, playhead, ...(p.markers ?? []).map((m) => m.time)];
  for (const t of p.tracks)
    for (const c of t.clips) if (!set.has(c.id)) points.push(c.start, clipEnd(c));
  return points;
}

/** Every cut on the timeline, plus its start and end, in order. */
export function editPoints(p: Project): Us[] {
  const points = new Set([0]);
  for (const t of p.tracks) for (const c of t.clips) points.add(c.start).add(clipEnd(c));
  return [...points].sort((a, b) => a - b);
}

/** Opens a gap on a track at `t`, splitting a clip that spans it. */
function openGap(p: Project, trackId: string, t: Us, length: Us): Project {
  const track = p.tracks.find((x) => x.id === trackId)!;
  const spanning = track.clips.find((c) => c.start < t && t < clipEnd(c));
  const split = spanning ? splitClips(p, t, [spanning.id]) : p;
  return mapTracks(split, (x) =>
    x.id === trackId
      ? { ...x, clips: x.clips.map((c) => (c.start >= t ? { ...c, start: c.start + length } : c)) }
      : x,
  );
}

export type InsertMode = 'insert' | 'append' | 'top';

/**
 * insert: at `at`, pushing later clips along. append: after the last clip on the
 * main track. top: at `at` on the lowest higher track with room, or a new one.
 */
export function editAsset(
  p: Project,
  asset: Asset,
  at: Us,
  mode: InsertMode,
  range?: SourceRange,
) {
  const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
  const tracks = p.tracks.filter((t) => t.kind === kind);
  const main = tracks.at(-1);
  if (!main) return insertAsset(p, asset, mode === 'append' ? 0 : at, undefined, range);
  const length = range ? range.out - range.in : asset.duration || STILL_DURATION;
  if (mode === 'append') {
    const last = main.clips.at(-1);
    return insertAsset(p, asset, last ? clipEnd(last) : 0, main.id, range);
  }
  if (mode === 'insert') return insertAsset(openGap(p, main.id, at, length), asset, at, main.id, range);
  const free = tracks
    .slice(0, -1)
    .findLast((t) => t.clips.every((c) => !overlaps(at, at + length, c.start, clipEnd(c))));
  if (free) return insertAsset(p, asset, at, free.id, range);
  const grown = addTrack(p, kind);
  const added = grown.tracks.find((t) => !p.tracks.includes(t))!;
  return insertAsset(grown, asset, at, added.id, range);
}

export const defaultTransform = () => ({ x: 0, y: 0, scale: 1, opacity: 1 });

/** Part of an asset to use, from the source viewer's in and out points. */
export interface SourceRange {
  in: Us;
  out: Us;
}

/** Adds an asset as a clip near `at`, creating a suitable track if there is none. */
export function insertAsset(
  p: Project,
  asset: Asset,
  at: Us,
  trackId?: string,
  range?: SourceRange,
): { project: Project; clipId: string } {
  const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
  let project = p;
  if (!project.tracks.some((t) => t.kind === kind)) project = addTrack(project, kind);
  const track =
    project.tracks.find((t) => t.id === trackId && t.kind === kind) ??
    project.tracks.findLast((t) => t.kind === kind)!;
  const clip: Clip = {
    id: newId(),
    assetId: asset.id,
    start: Math.max(0, at),
    inPoint: range?.in ?? 0,
    outPoint: range?.out ?? (asset.duration || STILL_DURATION),
    volume: 1,
    transform: defaultTransform(),
    ...(asset.grade && { grade: asset.grade }),
  };
  return { project: place(project, [{ clip, trackId: track.id }], 0), clipId: clip.id };
}

/** Adds an asset at exactly `at`, on the lowest track with room there, or a new one. */
export function insertBeside(p: Project, asset: Asset, at: Us) {
  const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
  const end = at + (asset.duration || STILL_DURATION);
  const free = p.tracks.findLast(
    (t) => t.kind === kind && t.clips.every((c) => !overlaps(at, end, c.start, clipEnd(c))),
  );
  const project = free ? p : addTrack(p, kind);
  return insertAsset(project, asset, at, (free ?? project.tracks.find((t) => !p.tracks.includes(t))!).id);
}

export const defaultText = (): TextStyle => ({
  content: 'Your title',
  font: 'Segoe UI, system-ui, sans-serif',
  size: 0.1,
  weight: 700,
  color: '#ffffff',
  align: 'center',
  background: null,
});

export function insertText(
  p: Project,
  at: Us,
  trackId?: string,
  style: Partial<TextStyle> = {},
  position: { x: number; y: number } = { x: 0, y: 0 },
): { project: Project; clipId: string } {
  const project = p.tracks.some((t) => t.kind === 'text') ? p : addTrack(p, 'text');
  const track =
    project.tracks.find((t) => t.id === trackId && t.kind === 'text') ??
    project.tracks.find((t) => t.kind === 'text')!;
  const clip: Clip = {
    id: newId(),
    start: Math.max(0, at),
    inPoint: 0,
    outPoint: STILL_DURATION,
    volume: 1,
    transform: { ...defaultTransform(), ...position },
    text: { ...defaultText(), ...style },
  };
  return { project: place(project, [{ clip, trackId: track.id }], 0), clipId: clip.id };
}
