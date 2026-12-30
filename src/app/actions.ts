import { player } from '../engine/player';
import {
  clipDuration,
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
import type { Asset, Clip, Project, TextStyle, TransitionType, Us } from '../model/types';
import { newProject } from '../state/media';
import { editor } from '../state/store';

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
  const { project, activeAsset } = editor();
  const asset = project.assets.find((a) => a.id === activeAsset);
  if (asset) addClip((p) => editAsset(p, asset, playhead(), mode));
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

export function handleKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (document.querySelector('dialog[open], [role=menu]')) return;
  if (target.closest('input:not([type=range], [type=checkbox]), textarea, select')) return;
  const mod = e.ctrlKey || e.metaKey;
  const { project, undo, redo, select } = editor();
  const { fps } = project.settings;
  // Sliders use the arrow keys themselves.
  const slider = target.matches('input[type=range]');

  const run = (): boolean => {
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
        if (target.closest('button')) return false;
        player.toggle();
        return true;
      case 's':
      case 'S':
        split();
        return true;
      case 'n':
      case 'N':
        editor().set({ snapping: !editor().snapping });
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
        player.toEdit(-1);
        return true;
      case 'ArrowDown':
        player.toEdit(1);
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
