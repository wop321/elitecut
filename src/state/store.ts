import { create } from 'zustand';
import { createProject, findClip, type SourceRange } from '../model/ops';
import type { Project, Us } from '../model/types';

const HISTORY_LIMIT = 200;

export type Page = 'media' | 'photo' | 'cut' | 'edit' | 'fusion' | 'color' | 'fairlight' | 'deliver';

export interface EditorState {
  project: Project;
  past: Project[];
  future: Project[];
  selection: string[];
  playhead: Us;
  playing: boolean;
  /** Timeline zoom, in pixels per second. */
  zoom: number;
  snapping: boolean;
  /** Assets whose files could not be found. */
  missing: string[];
  notice: string | null;
  dialog: 'export' | 'transcribe' | 'speak' | 'settings' | 'shortcuts' | null;
  /** Panel in the top left. */
  browser: 'media' | 'transitions' | 'titles' | 'effects' | 'index' | null;
  /** Panel in the top right. */
  side: 'inspector' | 'mixer' | 'metadata' | null;
  /** Panels a page can do without, by name, that were turned off. */
  hidden: string[];
  /** What the viewer shows on pages with one viewer. */
  viewer: 'timeline' | 'source';
  /** Media selected in the pool. */
  activeAsset: string | null;
  /** In and out points set in the source viewer. */
  sourceRange: ({ assetId: string } & SourceRange) | null;
  loop: boolean;
  /** Mutes the preview only, never the export. */
  muted: boolean;
  safeAreas: boolean;
  /** Fraction of full resolution used by the preview. */
  previewScale: number;
  /** Previews clips without effects and grades. */
  bypass: boolean;
  page: Page;
  tool: 'select' | 'blade';
  saved: boolean;

  /** Applies an edit as one undo step. */
  commit(edit: (p: Project) => Project): void;
  /** Applies an edit without an undo step; finish with `endGesture`. */
  preview(project: Project): void;
  /** Records everything since `before` as one undo step. */
  endGesture(before: Project): void;
  undo(): void;
  redo(): void;
  select(ids: string[]): void;
  set(patch: Partial<EditorState>): void;
}

/** Drops selected ids that no longer exist. */
const prune = (project: Project, ids: string[]) => ids.filter((id) => findClip(project, id));

/** Undo and redo restore edits, photo grades included, but never which media is imported. */
const withAssets = (project: Project, current: Project): Project => ({
  ...project,
  assets: current.assets.map((a) => {
    const then = project.assets.find((b) => b.id === a.id);
    return then && then.grade !== a.grade ? { ...a, grade: then.grade } : a;
  }),
});

export const useEditor = create<EditorState>()((set) => ({
  project: createProject(),
  past: [],
  future: [],
  selection: [],
  playhead: 0,
  playing: false,
  zoom: 60,
  snapping: true,
  missing: [],
  notice: null,
  dialog: null,
  browser: 'media',
  side: null,
  hidden: ['fusion.clips'],
  viewer: 'timeline',
  activeAsset: null,
  sourceRange: null,
  loop: false,
  muted: false,
  safeAreas: false,
  previewScale: 1,
  bypass: false,
  page: 'cut',
  tool: 'select',
  saved: true,

  commit: (edit) =>
    set((s) => {
      const project = edit(s.project);
      if (project === s.project) return s;
      return {
        project,
        past: [...s.past, s.project].slice(-HISTORY_LIMIT),
        future: [],
        selection: prune(project, s.selection),
      };
    }),
  preview: (project) => set({ project }),
  endGesture: (before) =>
    set((s) =>
      s.project === before ? s : { past: [...s.past, before].slice(-HISTORY_LIMIT), future: [] },
    ),
  undo: () =>
    set((s) => {
      const last = s.past.at(-1);
      if (!last) return s;
      const project = withAssets(last, s.project);
      return {
        project,
        past: s.past.slice(0, -1),
        future: [s.project, ...s.future],
        selection: prune(project, s.selection),
      };
    }),
  redo: () =>
    set((s) => {
      const [next, ...future] = s.future;
      if (!next) return s;
      const project = withAssets(next, s.project);
      return {
        project,
        past: [...s.past, s.project],
        future,
        selection: prune(project, s.selection),
      };
    }),
  select: (selection) => set({ selection }),
  set: (patch) => set(patch),
}));

export const editor = useEditor.getState;
