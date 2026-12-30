import { player } from '../engine/player';
import {
  clipDuration,
  clipTransform,
  addKeyframe,
  removeKeyframe,
  clipEnd,
  deleteClips,
  editAsset,
  insertAsset,
  insertText,
  quantize,
  rippleDelete,
  splitClips,
  trimClip,
  updateClips,
  type InsertMode,
} from '../model/ops';
import { createEffect } from '../model/look';
import type {
  Asset,
  Clip,
  EffectType,
  Project,
  TextStyle,
  TransitionType,
  Us,
} from '../model/types';
import { importFiles, newProject } from '../state/media';
import { editor, type EditorState, type Page } from '../state/store';

export const ASSET_MIME = 'application/x-elitecut-asset';

const playhead = () => quantize(editor().playhead, editor().project.settings.fps);

export function split() {
  const { selection, commit } = editor();
  const t = playhead();
  commit((p) => {
    const next = splitClips(p, t, selection);
    const changed = next.tracks.some((track, i) => track !== p.tracks[i]);
    return changed ? next : p;
  });
}

export function removeSelection(ripple = false) {
  const { selection, commit } = editor();
  if (selection.length) commit((p) => (ripple ? rippleDelete : deleteClips)(p, selection));
}

export function selectAll() {
  editor().select(editor().project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
}

/** Runs an edit that adds a clip, then selects the new clip. */
function addClip(edit: (p: Project) => { project: Project; clipId: string }) {
  let id = '';
  editor().commit((p) => {
    const result = edit(p);
    id = result.clipId;
    return result.project;
  });
  editor().select([id]);
}

export const addAsset = (asset: Asset, at: Us = playhead(), trackId?: string) =>
  addClip((p) => insertAsset(p, asset, at, trackId));

/** Adds the media selected in the pool. */
export function editActive(mode: InsertMode) {
  const { project, activeAsset, sourceRange } = editor();
  const asset = project.assets.find((a) => a.id === activeAsset);
  const range = sourceRange?.assetId === activeAsset ? sourceRange : undefined;
  if (asset) addClip((p) => editAsset(p, asset, playhead(), mode, range));
}

export function addTitle(style: Partial<TextStyle> = {}, position = { x: 0, y: 0 }) {
  addClip((p) => insertText(p, playhead(), undefined, style, position));
  editor().set({ side: 'inspector' });
}

/** Selected visual clips, or else the clip that starts nearest the playhead. */
function transitionTargets(): Clip[] {
  const { project, selection } = editor();
  const clips = project.tracks.filter((t) => t.kind !== 'audio').flatMap((t) => t.clips);
  const selected = clips.filter((c) => selection.includes(c.id));
  if (selected.length) return selected;
  const t = playhead();
  const nearest = project.tracks
    .filter((track) => track.kind === 'video')
    .flatMap((track) => track.clips.slice(1))
    .sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t))[0];
  return nearest ? [nearest] : [];
}

/** Sets how clips begin; null makes a plain cut. */
export function setTransition(type: TransitionType | null) {
  const ids = transitionTargets().map((c) => c.id);
  if (!ids.length) {
    editor().set({ notice: 'Select a clip first. The transition plays as that clip begins.' });
    return;
  }
  editor().commit((p) =>
    updateClips(p, ids, (c) => ({
      ...c,
      transitionIn: type
        ? { type, duration: c.transitionIn?.duration ?? Math.min(1e6, clipDuration(c)) }
        : undefined,
    })),
  );
}

/** The clip that colour and effects tools act on: the selection, or the top one in view. */
export function targetClip(project: Project, selection: string[], t: Us): Clip | null {
  const clips = project.tracks.filter((k) => k.kind !== 'audio').flatMap((k) => k.clips);
  const chosen = clips.filter((c) => selection.includes(c.id));
  if (chosen.length) return chosen[0];
  return clips.find((c) => c.start <= t && t < clipEnd(c)) ?? null;
}

export function addEffect(type: EffectType) {
  const { project, selection, playhead: t, commit } = editor();
  const clip = targetClip(project, selection, t);
  if (!clip) {
    editor().set({ notice: 'Select a clip, or move the playhead over one, to add an effect.' });
    return;
  }
  commit((p) =>
    updateClips(p, [clip.id], (c) => ({ ...c, effects: [...(c.effects ?? []), createEffect(type)] })),
  );
  editor().select([clip.id]);
}

export function toggleKeyframe(clip: Clip) {
  const t = playhead();
  const time = clip.inPoint + t - clip.start;
  const exists = clip.keyframes?.some((k) => Math.abs(k.time - time) <= 1000);
  editor().commit((p) =>
    updateClips(p, [clip.id], (c) =>
      exists ? removeKeyframe(c, t) : addKeyframe(c, t, clipTransform(c, t)),
    ),
  );
}

/** Adds a marker at the playhead, or removes the one there. */
export function toggleMarker() {
  const time = playhead();
  editor().commit((p) => {
    const markers = p.markers ?? [];
    const rest = markers.filter((m) => m.time !== time);
    const next = rest.length < markers.length ? rest : [...rest, { id: crypto.randomUUID(), time }];
    return { ...p, markers: next.sort((a, b) => a.time - b.time) };
  });
}

export function toMarker(direction: 1 | -1) {
  const { project, playhead: t } = editor();
  const times = (project.markers ?? []).map((m) => m.time);
  const next = direction > 0 ? times.find((m) => m > t + 1000) : times.findLast((m) => m < t - 1000);
  if (next !== undefined) player.seek(next);
}

export function markRange(edge: 'in' | 'out' | 'clear') {
  const t = playhead();
  editor().commit((p) => {
    if (edge === 'clear') return { ...p, markIn: undefined, markOut: undefined };
    if (edge === 'in') return { ...p, markIn: t, markOut: p.markOut && p.markOut > t ? p.markOut : undefined };
    return { ...p, markOut: t, markIn: p.markIn !== undefined && p.markIn < t ? p.markIn : undefined };
  });
}

/** Saves the frame in the viewer to the media pool. */
export async function grabStill() {
  const name = `Still ${new Date().toLocaleTimeString().replaceAll(':', '.')}.png`;
  const blob = await player.grabStill();
  if (!blob) return;
  await importFiles([new File([blob], name, { type: 'image/png' })]);
  editor().set({ notice: `Saved ${name} to the media pool.` });
}

export const PAGES: [Page, string][] = [
  ['media', 'Media'],
  ['photo', 'Photo'],
  ['cut', 'Cut'],
  ['edit', 'Edit'],
  ['fusion', 'Fusion'],
  ['color', 'Color'],
  ['fairlight', 'Fairlight'],
  ['deliver', 'Deliver'],
];

type Panels = Pick<EditorState, 'browser' | 'side'>;

/** Every page remembers which of its panels are open. */
const panels: Record<Page, Panels> = {
  media: { browser: null, side: null },
  photo: { browser: 'media', side: 'inspector' },
  cut: { browser: 'media', side: null },
  edit: { browser: 'media', side: 'inspector' },
  fusion: { browser: null, side: 'inspector' },
  color: { browser: null, side: null },
  fairlight: { browser: null, side: 'mixer' },
  deliver: { browser: null, side: null },
};

export function openPage(page: Page) {
  const { page: from, browser, side, set } = editor();
  if (page === from) return;
  if (page === 'media' || page === 'photo') player.pause();
  panels[from] = { browser, side };
  set({ page, ...panels[page], viewer: 'timeline' });
}

/** Shows or hides a panel that belongs to one page. */
export function togglePanel(name: string) {
  const { hidden, set } = editor();
  set({ hidden: hidden.includes(name) ? hidden.filter((h) => h !== name) : [...hidden, name] });
}

/** Plays the picture backwards, without sound, until something else moves the playhead. */
export function playBackwards() {
  player.pause();
  const from = editor().playhead;
  const began = performance.now();
  let last = from;
  const tick = () => {
    const { playhead, playing } = editor();
    if (playing || playhead !== last || !last) return;
    player.seek(Math.max(0, from - (performance.now() - began) * 1000));
    last = editor().playhead;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Trims every clip under the playhead (or just selected ones) to the playhead. */
export function trimToPlayhead(edge: 'start' | 'end') {
  const { selection, commit } = editor();
  const t = playhead();
  commit((p) => {
    const under = p.tracks
      .flatMap((track) => track.clips)
      .filter((c) => c.start < t && t < clipEnd(c));
    const chosen = under.filter((c) => selection.includes(c.id));
    return (chosen.length ? chosen : under).reduce((q, c) => trimClip(q, c.id, edge, t), p);
  });
}

export function zoomBy(factor: number) {
  editor().set({ zoom: Math.min(600, Math.max(2, editor().zoom * factor)) });
}

export function startNewProject() {
  if (confirm('Start a new project? This removes the current timeline and its media from EliteCut.')) {
    newProject();
  }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.getElementById('viewer')?.requestFullscreen();
}

/** Whether the focused control was clicked, rather than reached with Tab. */
let clicked = false;
export const notePointer = () => {
  clicked = true;
};

export function handleKey(e: KeyboardEvent) {
  if (e.key === 'Tab') clicked = false;
  const target = e.target as HTMLElement;
  if (document.querySelector('dialog[open], [role=menu]')) return;
  if (target.closest('input:not([type=range], [type=checkbox]), textarea, select')) return;
  const mod = e.ctrlKey || e.metaKey;
  const { project, undo, redo, select } = editor();
  const { fps } = project.settings;
  // Sliders use the arrow keys themselves.
  const slider = target.matches('input[type=range]');

  const run = (): boolean => {
    // Pages: Shift+1 to Shift+8, by key position so any keyboard layout works.
    const digit = e.shiftKey && !mod && /^Digit([1-8])$/.exec(e.code);
    if (digit) {
      openPage(PAGES[+digit[1] - 1][0]);
      return true;
    }
    if (e.altKey && e.key.toLowerCase() === 'x') {
      markRange('clear');
      return true;
    }
    if (mod) {
      switch (e.key.toLowerCase()) {
        case 'z':
          (e.shiftKey ? redo : undo)();
          return true;
        case 'y':
          redo();
          return true;
        case 'a':
          (e.shiftKey ? () => select([]) : selectAll)();
          return true;
        case 'e':
          editor().set({ dialog: 'export' });
          return true;
      }
      return false;
    }
    if (slider && /^(Arrow|Home|End)/.test(e.key)) return false;
    switch (e.key) {
      case ' ':
        // A button reached with the keyboard is pressed; one just clicked is not.
        if (target.closest('button') && !clicked) return false;
        if (editor().viewer === 'source') {
          const play = document.querySelector<HTMLElement>('[aria-label="Play clip"], [aria-label="Pause clip"]');
          if (play) {
            play.click();
            return true;
          }
        }
        player.toggle();
        return true;
      case 's':
      case 'S':
        split();
        return true;
      case 'm':
      case 'M':
        toggleMarker();
        return true;
      case 'i':
      case 'I':
        markRange('in');
        return true;
      case 'o':
      case 'O':
        markRange('out');
        return true;
      case 'a':
      case 'A':
        editor().set({ tool: 'select' });
        return true;
      case 'b':
      case 'B':
        editor().set({ tool: 'blade' });
        return true;
      case 'n':
      case 'N':
        editor().set({ snapping: !editor().snapping });
        return true;
      case 'j':
      case 'J':
        playBackwards();
        return true;
      case 'l':
      case 'L':
        editor().set({ loop: !editor().loop });
        return true;
      case 'f':
      case 'F':
        toggleFullscreen();
        return true;
      case '[':
        trimToPlayhead('start');
        return true;
      case ']':
        trimToPlayhead('end');
        return true;
      case 'Delete':
      case 'Backspace':
        removeSelection(e.shiftKey);
        return true;
      case 'ArrowLeft':
        player.step(e.shiftKey ? -fps : -1);
        return true;
      case 'ArrowRight':
        player.step(e.shiftKey ? fps : 1);
        return true;
      case 'ArrowUp':
        if (e.shiftKey) toMarker(-1);
        else player.toEdit(-1);
        return true;
      case 'ArrowDown':
        if (e.shiftKey) toMarker(1);
        else player.toEdit(1);
        return true;
      case 'Home':
        player.seek(0);
        return true;
      case 'End':
        player.toEnd();
        return true;
      case '=':
      case '+':
        zoomBy(1.4);
        return true;
      case '-':
        zoomBy(1 / 1.4);
        return true;
    }
    return false;
  };
  if (run()) e.preventDefault();
}
