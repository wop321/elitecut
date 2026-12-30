import { player } from '../engine/player';
import { deleteClips, insertAsset, insertText, quantize, rippleDelete, splitClips } from '../model/ops';
import type { Asset, Us } from '../model/types';
import { editor } from '../state/store';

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

export function addAsset(asset: Asset, at: Us = playhead(), trackId?: string) {
  let id = '';
  editor().commit((p) => {
    const result = insertAsset(p, asset, at, trackId);
    id = result.clipId;
    return result.project;
  });
  editor().select([id]);
}

export function addText() {
  let id = '';
  editor().commit((p) => {
    const result = insertText(p, playhead());
    id = result.clipId;
    return result.project;
  });
  editor().select([id]);
}

export function zoomBy(factor: number) {
  editor().set({ zoom: Math.min(600, Math.max(2, editor().zoom * factor)) });
}

export function handleKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (document.querySelector('dialog[open]')) return;
  if (target.closest('input:not([type=range]), textarea, select')) return;
  const mod = e.ctrlKey || e.metaKey;
  const { project, undo, redo, select } = editor();
  const { fps } = project.settings;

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
          select(project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
          return true;
      }
      return false;
    }
    // Sliders use the arrow keys themselves.
    const slider = target.matches('input[type=range]');
    switch (e.key) {
      case ' ':
        if (target.closest('button')) return false;
        player.toggle();
        return true;
      case 's':
      case 'S':
        split();
        return true;
      case 'Delete':
      case 'Backspace':
        removeSelection(e.shiftKey);
        return true;
      case 'ArrowLeft':
        if (slider) return false;
        player.step(e.shiftKey ? -fps : -1);
        return true;
      case 'ArrowRight':
        if (slider) return false;
        player.step(e.shiftKey ? fps : 1);
        return true;
      case 'Home':
        if (slider) return false;
        player.seek(0);
        return true;
      case 'End':
        if (slider) return false;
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
