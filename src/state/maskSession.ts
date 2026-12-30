import { create } from 'zustand';
import type { MaskPoint, MaskReply, MaskRequest } from '../ai/mask.worker';
import { buildTrack, masks } from '../engine/masks';
import { player } from '../engine/player';
import { isNeutral } from '../model/look';
import { findAsset, findClip, newId, updateClips } from '../model/ops';
import type { Clip, Us } from '../model/types';
import { saveMask } from '../persist/storage';
import { editor } from './store';

interface MaskSession {
  clipId: string | null;
  step: 'loading' | 'pick' | 'tracking';
  /** Source and timeline time of the frame the points are on. */
  time: Us;
  playhead: Us;
  points: MaskPoint[];
  /** Smallest first. */
  outlines: Uint8Array[];
  choice: number;
  /** An outline for the newest points is on its way. */
  busy: boolean;
  /** Loading or tracking, 0..1. */
  progress: number;
  /** The latest error. */
  error: string | null;
}

const idle: MaskSession = {
  clipId: null,
  step: 'loading',
  time: 0,
  playhead: 0,
  points: [],
  outlines: [],
  choice: 0,
  busy: false,
  progress: 0,
  error: null,
};

export const useMaskSession = create<MaskSession>()(() => idle);
const { setState: set, getState: get } = useMaskSession;

let worker: Worker | null = null;
let lookId = 0;
/** The user's own choice of size, kept while they add points. */
let chosen: number | null = null;

const send = (m: MaskRequest) => worker?.postMessage(m);

export function cancelMask() {
  worker?.terminate();
  worker = null;
  set(idle);
}

/** Starts picking a subject in a clip. */
export function startMask(clip: Clip) {
  const { project, missing } = editor();
  const asset = findAsset(project, clip.assetId);
  const file = asset && player.pool.file(asset.id);
  if (!asset || !file || missing.includes(asset.id)) {
    editor().set({ notice: 'This clip’s file is missing. Import it again first.' });
    return;
  }
  cancelMask();
  player.pause();
  editor().select([clip.id]);
  const { playhead } = editor();
  if (playhead < clip.start || playhead >= clip.start + clip.outPoint - clip.inPoint) player.seek(clip.start);
  chosen = null;
  set({ ...idle, clipId: clip.id });

  const mine = (worker = new Worker(new URL('../ai/mask.worker.ts', import.meta.url), { type: 'module' }));
  const fail = (message: string) => {
    if (mine !== worker) return;
    console.error('Smart Mask failed', message);
    cancelMask();
    editor().set({ notice: `Smart Mask stopped: ${message}.` });
  };
  mine.onerror = (e) => fail(e.message || 'it could not start');
  mine.onmessage = ({ data }: MessageEvent<MaskReply>) => {
    if (mine !== worker) return;
    switch (data.type) {
      case 'progress':
        set({ progress: data.value });
        break;
      case 'ready':
        set({ step: 'pick', progress: 0 });
        break;
      case 'looked':
        if (data.id === lookId) set({ outlines: data.outlines, choice: chosen ?? data.best, busy: false });
        break;
      case 'tracked':
        finish(clip.id, data.frames, data.lost);
        break;
      case 'error':
        fail(data.message);
        break;
    }
  };
  send({ type: 'open', file, image: asset.kind === 'image' });
}

/** Adds a point to the subject, or takes a part away. */
export function addMaskPoint(point: MaskPoint) {
  const { clipId, step, playhead, points } = get();
  const found = clipId && findClip(editor().project, clipId);
  if (!found || step !== 'pick') return;
  const { clip } = found;
  const now = editor().playhead;
  // On another frame the old points mean nothing.
  const next = now === playhead ? [...points, point] : [point];
  if (!next.some((p) => p.add)) return;
  if (now !== playhead) chosen = null;
  const time = findAsset(editor().project, clip.assetId)?.duration ? clip.inPoint + now - clip.start : 0;
  set({ points: next, playhead: now, time, busy: true, ...(now !== playhead && { outlines: [] }) });
  send({ type: 'look', id: ++lookId, time, points: next });
}

export function chooseOutline(choice: number) {
  chosen = choice;
  set({ choice });
}

export function clearMaskPoints() {
  lookId++;
  chosen = null;
  set({ points: [], outlines: [], busy: false });
}

export function trackMask() {
  const { clipId, choice } = get();
  const found = clipId && findClip(editor().project, clipId);
  if (!found) return cancelMask();
  const { inPoint, outPoint } = found.clip;
  const frame = 1e6 / editor().project.settings.fps;
  set({ step: 'tracking', progress: 0 });
  send({ type: 'track', choice, from: inPoint, to: Math.round(outPoint - frame) });
}

function finish(clipId: string, frames: { time: Us; cells: Uint8Array }[], lost: Us[]) {
  cancelMask();
  const { project, commit } = editor();
  const clip = findClip(project, clipId)?.clip;
  if (!clip) return;
  const id = newId();
  const track = buildTrack(frames);
  masks.set(id, track);
  saveMask(id, track).catch((e) => {
    console.error('Could not store the mask', e);
    editor().set({ notice: 'There is no room to store this mask, so it will be gone after a reload.' });
  });
  const styled = clip.effects?.some((e) => e.enabled) || !isNeutral(clip.grade);
  commit((p) =>
    updateClips(p, [clipId], (c) => ({
      ...c,
      mask: { use: styled ? 'limit' : 'cutout', invert: false, soft: 0, grow: 0, ...c.mask, id },
    })),
  );
  if (lost.length) {
    const at = lost.map((t) => `${((clip.start + t - clip.inPoint) / 1e6).toFixed(1)} s`).join(' and ');
    editor().set({ notice: `Lost the subject at ${at}. Split the clip there and track the rest again.` });
  }
}
