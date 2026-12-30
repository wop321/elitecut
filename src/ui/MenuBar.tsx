import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  PAGES,
  grabStill,
  markRange,
  openPage,
  playBackwards,
  toMarker,
  toggleMarker,
  removeSelection,
  selectAll,
  setTransition,
  split,
  startNewProject,
  toggleFullscreen,
  trimToPlayhead,
  addTitle,
  zoomBy,
} from '../app/actions';
import { player } from '../engine/player';
import { addTrack, projectDuration } from '../model/ops';
import type { TrackKind } from '../model/types';
import { importFiles } from '../state/media';
import { editor, useEditor, type EditorState } from '../state/store';
import { Logo } from './Icon';

type Item =
  | { label: string; keys?: string; run(): void; enabled?: boolean; checked?: boolean }
  | null;

export function pickFiles() {
  const input = Object.assign(document.createElement('input'), {
    type: 'file',
    multiple: true,
    accept: 'video/*,audio/*,image/*,.mkv,.mov',
  });
  input.onchange = () => void importFiles([...input.files!]);
  input.click();
}

function menus(s: EditorState): [string, Item[]][] {
  const { set } = s;
  const some = s.selection.length > 0;
  const content = projectDuration(s.project) > 0;
  const track = (kind: TrackKind) => () => s.commit((p) => addTrack(p, kind));
  const browser = (name: NonNullable<EditorState['browser']>) => () =>
    set({ browser: s.browser === name ? null : name });
  const side = (name: NonNullable<EditorState['side']>) => () =>
    set({ side: s.side === name ? null : name });
  return [
    ['File', [
      { label: 'New Project…', run: startNewProject },
      { label: 'Import Media…', run: pickFiles },
      null,
      { label: 'Project Settings…', run: () => set({ dialog: 'settings' }) },
      { label: 'Quick Export…', keys: 'Ctrl+E', run: () => set({ dialog: 'export' }), enabled: content },
    ]],
    ['Edit', [
      { label: 'Undo', keys: 'Ctrl+Z', run: s.undo, enabled: s.past.length > 0 },
      { label: 'Redo', keys: 'Ctrl+Shift+Z', run: s.redo, enabled: s.future.length > 0 },
      null,
      { label: 'Delete', keys: 'Del', run: () => removeSelection(), enabled: some },
      { label: 'Ripple Delete', keys: 'Shift+Del', run: () => removeSelection(true), enabled: some },
      null,
      { label: 'Select All', keys: 'Ctrl+A', run: selectAll, enabled: content },
      { label: 'Deselect All', keys: 'Ctrl+Shift+A', run: () => s.select([]), enabled: some },
    ]],
    ['Trim', [
      { label: 'Trim Start to Playhead', keys: '[', run: () => trimToPlayhead('start'), enabled: content },
      { label: 'Trim End to Playhead', keys: ']', run: () => trimToPlayhead('end'), enabled: content },
    ]],
    ['Timeline', [
      { label: 'Add Video Track', run: track('video') },
      { label: 'Add Audio Track', run: track('audio') },
      { label: 'Add Text Track', run: track('text') },
      null,
      { label: 'Transcribe…', run: () => set({ dialog: 'transcribe' }), enabled: content },
      { label: 'Text to Speech…', run: () => set({ dialog: 'speak' }) },
      null,
      { label: 'Snapping', keys: 'N', run: () => set({ snapping: !s.snapping }), checked: s.snapping },
      { label: 'Zoom In', keys: '+', run: () => zoomBy(1.4) },
      { label: 'Zoom Out', keys: '-', run: () => zoomBy(1 / 1.4) },
    ]],
    ['Clip', [
      { label: 'Split Clip', keys: 'S', run: split, enabled: content },
      { label: 'Add Title', run: () => addTitle() },
      null,
      { label: 'Cut', run: () => setTransition(null), enabled: content },
      { label: 'Crossfade', run: () => setTransition('crossfade'), enabled: content },
      { label: 'Dip to Black', run: () => setTransition('dip'), enabled: content },
      { label: 'Wipe', run: () => setTransition('wipe'), enabled: content },
    ]],
    ['Mark', [
      { label: 'Add or Remove Marker', keys: 'M', run: toggleMarker },
      { label: 'Previous Marker', keys: 'Shift+↑', run: () => toMarker(-1), enabled: !!s.project.markers?.length },
      { label: 'Next Marker', keys: 'Shift+↓', run: () => toMarker(1), enabled: !!s.project.markers?.length },
      { label: 'Remove All Markers', run: () => s.commit((p) => ({ ...p, markers: [] })), enabled: !!s.project.markers?.length },
      null,
      { label: 'Mark In', keys: 'I', run: () => markRange('in') },
      { label: 'Mark Out', keys: 'O', run: () => markRange('out') },
      { label: 'Clear In and Out', keys: 'Alt+X', run: () => markRange('clear') },
    ]],
    ['View', [
      { label: 'Effects Library', run: browser('effects'), checked: s.browser === 'effects' },
      { label: 'Bypass Color and Effects', run: () => set({ bypass: !s.bypass }), checked: s.bypass },
      { label: 'Grab Still', run: () => void grabStill(), enabled: content },
      null,
      { label: 'Media Pool', run: browser('media'), checked: s.browser === 'media' },
      { label: 'Transitions', run: browser('transitions'), checked: s.browser === 'transitions' },
      { label: 'Titles', run: browser('titles'), checked: s.browser === 'titles' },
      { label: 'Mixer', run: side('mixer'), checked: s.side === 'mixer' },
      { label: 'Inspector', run: side('inspector'), checked: s.side === 'inspector' },
      null,
      { label: 'Safe Areas', run: () => set({ safeAreas: !s.safeAreas }), checked: s.safeAreas },
      { label: 'Full Screen Viewer', keys: 'F', run: toggleFullscreen },
    ]],
    ['Playback', [
      { label: s.playing ? 'Pause' : 'Play', keys: 'Space', run: () => player.toggle(), enabled: content },
      { label: 'Loop', keys: 'L', run: () => set({ loop: !s.loop }), checked: s.loop },
      null,
      { label: 'Previous Edit', keys: '↑', run: () => player.toEdit(-1), enabled: content },
      { label: 'Next Edit', keys: '↓', run: () => player.toEdit(1), enabled: content },
      { label: 'Play Backwards', keys: 'J', run: playBackwards, enabled: content },
      { label: 'Go to Start', keys: 'Home', run: () => player.seek(0) },
      { label: 'Go to End', keys: 'End', run: () => player.toEnd(), enabled: content },
      null,
      { label: 'Mute Preview', run: () => set({ muted: !s.muted }), checked: s.muted },
    ]],
    ['Workspace', PAGES.map(([page, label], i) => ({
      label,
      keys: `Shift+${i + 1}`,
      run: () => openPage(page),
      checked: s.page === page,
    }))],
    ['Help', [{ label: 'Keyboard Shortcuts', run: () => set({ dialog: 'shortcuts' }) }]],
  ];
}

function Menu({ items, onClose }: { items: Item[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus(), []);
  const arrows = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    const index = all.indexOf(document.activeElement as HTMLElement);
    all[(index + step + all.length) % all.length]?.focus();
  };
  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={arrows}
      className="absolute top-full left-0 z-30 min-w-56 border border-black bg-panel py-1"
    >
      {items.map((item, i) =>
        item ? (
          <button
            key={item.label}
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            disabled={item.enabled === false}
            onClick={() => {
              onClose();
              item.run();
            }}
            onPointerEnter={(e) => e.currentTarget.focus()}
            className="flex h-6 w-full items-center pr-3 text-left outline-none focus:bg-raised focus:text-bright disabled:opacity-40"
          >
            <span className="w-6 text-center">{item.checked && '✓'}</span>
            <span className="flex-1">{item.label}</span>
            <span className="pl-8 text-dim">{item.keys}</span>
          </button>
        ) : (
          <hr key={i} className="my-1 border-black/60" />
        ),
      )}
    </div>
  );
}

export function MenuBar() {
  const state = useEditorMenus();
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLElement>(null);
  const list = menus(state);

  useEffect(() => {
    if (open === null) return;
    const outside = (e: Event) => {
      if (!bar.current!.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = (focus: number) => {
    setOpen(null);
    bar.current!.querySelectorAll<HTMLElement>('[aria-haspopup]')[focus].focus();
  };

  return (
    <nav
      ref={bar}
      aria-label="Main menu"
      className="flex h-7.25 items-center bg-chrome pr-3 pl-1.5 text-[12.5px]"
      onKeyDown={(e) => {
        if (open === null) return;
        if (e.key === 'Escape') close(open);
        else if (e.key === 'ArrowRight') setOpen((open + 1) % list.length);
        else if (e.key === 'ArrowLeft') setOpen((open + list.length - 1) % list.length);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Logo size={22} />
      <h1 className="mr-1.5 ml-2">EliteCut</h1>
      {list.map(([name, items], i) => (
        <div key={name} className="relative">
          <button
            aria-haspopup="menu"
            aria-expanded={open === i}
            className={`h-7.25 px-2 hover:text-bright ${open === i ? 'bg-raised text-bright' : ''}`}
            onClick={() => setOpen(open === i ? null : i)}
            onPointerEnter={() => open !== null && setOpen(i)}
          >
            {name}
          </button>
          {open === i && <Menu items={items} onClose={() => setOpen(null)} />}
        </div>
      ))}
    </nav>
  );
}

/** Re-renders for menu state, but not on every frame of playback. */
function useEditorMenus(): EditorState {
  useEditor((s) => s.project);
  useEditor((s) => s.selection);
  useEditor((s) => s.browser);
  useEditor((s) => s.side);
  useEditor((s) => s.playing);
  useEditor((s) => `${s.snapping}${s.loop}${s.muted}${s.safeAreas}${s.bypass}${s.page}${s.past.length}/${s.future.length}`);
  return editor();
}
