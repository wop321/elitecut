import { useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { isNeutral, LOOKS, neutralGrade } from '../model/look';
import type { Effect, Grade } from '../model/types';
import { editor } from '../state/store';
import { Shot, type Picture } from './ColorThumbs';
import type { GradeEditor } from './ColorTools';
import { Reset } from './fields';

interface SavedGrade {
  id: string;
  name: string;
  grade: Grade;
}

const KEY = 'elitecut.grades';

function load(): SavedGrade[] {
  try {
    const list: SavedGrade[] = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return list.filter((g) => g.id && g.grade?.curves).map((g) => ({ ...g, grade: { ...neutralGrade(), ...g.grade } }));
  } catch {
    return [];
  }
}

/** Grades kept in this browser, and the one last copied. Shared by all projects. */
const useGrades = create<{ copied: Grade | null; saved: SavedGrade[] }>()(() => ({ copied: null, saved: load() }));

function store(change: (list: SavedGrade[]) => SavedGrade[]) {
  const saved = change(useGrades.getState().saved);
  useGrades.setState({ saved });
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    editor().set({ notice: 'This browser is out of space, so the grade is kept only until you close the page.' });
  }
}

const Glyph = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.200" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);

export function Mini({ label, d, disabled, onClick }: { label: string; d: string; disabled?: boolean; onClick(): void }) {
  return (
    <button className="mini" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Glyph d={d} />
    </button>
  );
}

const COPY = 'M5.500 5.500h8v8h-8zM3.500 10.500h-1v-8h8v1';
const PASTE = 'M5.500 3h-2v10.500h9V3h-2M5.500 1.800h5v2.400h-5zM8 6.500v4.500M6 9l2 2 2-2';
const SAVE = 'M8 3v10M3 8h10';
const REMOVE = 'm4.500 4.500 7 7M11.500 4.500l-7 7';

/** Copy, paste and reset for the whole grade. */
export function GradeActions({ grade, edit, disabled }: GradeEditor & { disabled?: boolean }) {
  const copied = useGrades((s) => s.copied);
  return (
    <span className="ml-auto flex">
      <Mini label="Copy grade" d={COPY} disabled={disabled} onClick={() => useGrades.setState({ copied: grade })} />
      <Mini label="Paste grade" d={PASTE} disabled={disabled || !copied} onClick={() => editor().commit(edit(copied!))} />
      <Reset label="grade" disabled={disabled || isNeutral(grade)} onClick={() => editor().commit(edit(neutralGrade()))} />
    </span>
  );
}

const PRESETS = [['None', neutralGrade()] as const, ...LOOKS.map(([name, look]) => [name, { ...neutralGrade(), ...look }] as const)];
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-x-1.5 gap-y-2 p-2';

interface GalleryProps extends GradeEditor {
  picture: Picture | null;
  effects?: Effect[];
}

function Tile({ name, look, current, picture, effects, onUse, children }: {
  name: string;
  look: Grade;
  current: Grade;
  picture: Picture | null;
  effects?: Effect[];
  onUse(): void;
  children?: ReactNode;
}) {
  const on = JSON.stringify(look) === JSON.stringify(current);
  return (
    <li className="group relative min-w-0">
      <button aria-pressed={on} aria-label={`Use ${name}`} title={`Use ${name}`} className="block w-full text-left" onClick={onUse}>
        <Shot
          picture={picture}
          effects={effects}
          grade={look}
          className={`outline-1 ${on ? 'outline-mark' : 'outline-black group-hover:outline-dim'}`}
        />
        {!children && <span className={`mt-1 block truncate text-[11px] ${on ? 'text-bright' : ''}`}>{name}</span>}
      </button>
      {children}
    </li>
  );
}

/** Ready-made looks, each shown on the current picture. */
export function Looks({ grade, edit, picture, effects }: GalleryProps) {
  return (
    <ul className={GRID}>
      {PRESETS.map(([name, look]) => (
        <Tile key={name} {...{ name, look, picture, effects }} current={grade} onUse={() => editor().commit(edit(look))} />
      ))}
    </ul>
  );
}

/** Keeps the current grade for later clips and projects. */
export function SaveGrade({ grade, disabled, onSaved }: { grade: Grade; disabled?: boolean; onSaved?(): void }) {
  return (
    <Mini
      label="Save current grade"
      d={SAVE}
      disabled={disabled || isNeutral(grade)}
      onClick={() => {
        store((list) => {
          let n = list.length + 1;
          while (list.some((g) => g.name === `Grade ${n}`)) n++;
          return [...list, { id: crypto.randomUUID(), name: `Grade ${n}`, grade }];
        });
        onSaved?.();
      }}
    />
  );
}

export function SavedGrades({ grade, edit, picture, effects }: GalleryProps) {
  const saved = useGrades((s) => s.saved);
  if (!saved.length) return <p className="px-3 py-3 text-[11px]">No saved grades</p>;
  return (
    <ul className={GRID}>
      {saved.map((g) => (
        <Tile
          key={g.id}
          name={g.name}
          look={g.grade}
          current={grade}
          picture={picture}
          effects={effects}
          onUse={() => editor().commit(edit(g.grade))}
        >
          <input
            aria-label={`Name of ${g.name}`}
            title="Click to rename"
            defaultValue={g.name}
            className="mt-0.5 w-full min-w-0 truncate bg-transparent text-[11px] focus:bg-well focus:text-bright"
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.value = g.name;
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              if (!name) e.currentTarget.value = g.name;
              else if (name !== g.name) store((list) => list.map((x) => (x.id === g.id ? { ...x, name } : x)));
            }}
          />
          <span className="absolute top-0 right-0 bg-black/70 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <Mini label={`Delete ${g.name}`} d={REMOVE} onClick={() => store((list) => list.filter((x) => x.id !== g.id))} />
          </span>
        </Tile>
      ))}
    </ul>
  );
}

const TABS = ['Looks', 'Saved'] as const;

/** Looks and saved grades in one panel. */
export function Gallery(props: GalleryProps & { disabled?: boolean }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Looks');
  return (
    <aside aria-label="Gallery" className="flex min-h-0 flex-col bg-panel">
      <div className="panel-title pr-1.5">
        {TABS.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)} className={tab === t ? 'text-bright' : 'text-dim hover:text-bright'}>
            {t}
          </button>
        ))}
        <span className="ml-auto flex">
          <SaveGrade grade={props.grade} disabled={props.disabled} onSaved={() => setTab('Saved')} />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!props.disabled && (tab === 'Looks' ? <Looks {...props} /> : <SavedGrades {...props} />)}
      </div>
    </aside>
  );
}

/** Marks a thumbnail whose clip or photo has a grade. Its parent must be positioned. */
export const GradedBadge = () => (
  <span title="Graded" className="absolute right-0 bottom-0 grid h-3.75 w-4 place-items-center bg-black/75 text-bright">
    <svg viewBox="0 0 16 16" width="11" height="11" role="img" aria-label="Graded">
      <path d="M8 2a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM5 7a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM11 7a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z" fill="none" stroke="currentColor" strokeWidth="1.200" />
    </svg>
  </span>
);
