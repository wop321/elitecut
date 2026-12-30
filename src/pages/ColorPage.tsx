import { useEffect, useReducer, useState } from 'react';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import { player } from '../engine/player';
import { isNeutral, neutralGrade } from '../model/look';
import { updateClips } from '../model/ops';
import type { Clip, Grade, Project } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Adjustments, Curves, Looks, Scopes, Wheels } from '../ui/ColorTools';
import { Preview } from '../ui/Preview';
import { useTarget } from '../ui/useTarget';

function Thumbnail({ clip }: { clip: Clip }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onVisuals(redraw), []);
  const visuals = clip.assetId ? getVisuals(clip.assetId) : undefined;
  const image = visuals?.thumbs[
    Math.min(visuals.thumbs.length - 1, Math.floor(clip.inPoint / 1e6 / visuals.thumbInterval))
  ];
  return (
    <canvas
      width={128}
      height={72}
      className="block aspect-video w-full bg-black"
      ref={(canvas) => {
        const ctx = canvas?.getContext('2d');
        if (ctx && image) ctx.drawImage(image, 0, 0, 128, 72);
      }}
    />
  );
}

/** Every video clip in order, to jump between shots. */
function ClipStrip({ current }: { current: Clip | null }) {
  const tracks = useEditor((s) => s.project.tracks);
  const clips = tracks
    .filter((t) => t.kind === 'video')
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start);
  return (
    <ul aria-label="Clips" className="flex h-22 gap-2 overflow-x-auto bg-panel p-2">
      {clips.map((c, i) => (
        <li key={c.id} className="w-26 shrink-0">
          <button
            aria-pressed={c.id === current?.id}
            onClick={() => {
              player.seek(c.start);
              editor().select([c.id]);
            }}
            className={`w-full ${c.id === current?.id ? 'text-bright ring-1 ring-mark' : 'hover:text-bright'}`}
          >
            <Thumbnail clip={c} />
            <span className="flex justify-between px-1 text-[11px]">
              {String(i + 1).padStart(2, '0')}
              {!isNeutral(c.grade) && <span>Graded</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const TABS = ['Curves', 'Scopes'] as const;

export function ColorPage() {
  const clip = useTarget();
  const [copied, setCopied] = useState<Grade | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Scopes');
  const grade = clip?.grade ?? neutralGrade();
  const edit = (patch: Partial<Grade>) => (p: Project) =>
    clip ? updateClips(p, [clip.id], (c) => ({ ...c, grade: { ...(c.grade ?? neutralGrade()), ...patch } })) : p;
  const tools = { grade, edit };

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,50fr)_auto_minmax(0,50fr)] gap-px bg-line">
      <div className="grid min-h-0 grid-cols-[clamp(150px,15vw,220px)_minmax(0,1fr)] gap-px">
        <aside aria-label="Looks" className="flex min-h-0 flex-col bg-panel">
          <h2 className="flex h-8.5 shrink-0 items-center border-b border-line bg-base px-3.5 text-bright">Looks</h2>
          <div className="min-h-0 flex-1 overflow-y-auto">{clip && <Looks {...tools} />}</div>
          <div className="grid gap-1.5 border-t border-line p-2">
            <button className="btn" disabled={!clip} onClick={() => setCopied(grade)}>Copy grade</button>
            <button className="btn" disabled={!clip || !copied} onClick={() => editor().commit(edit(copied!))}>Paste grade</button>
            <button className="btn" disabled={isNeutral(clip?.grade)} onClick={() => editor().commit(edit(neutralGrade()))}>Reset grade</button>
          </div>
        </aside>
        <Preview />
      </div>
      <ClipStrip current={clip} />
      {clip ? (
        <div key={clip.id} className="grid min-h-0 grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-px">
          <section aria-label="Primaries" className="min-h-0 overflow-y-auto bg-panel">
            <h2 className="px-3 pt-2 font-semibold text-bright">Primaries</h2>
            <Wheels {...tools} />
            <Adjustments {...tools} />
          </section>
          <section aria-label="Curves and scopes" className="grid min-h-0 gap-px max-[1299px]:grid-rows-[auto_minmax(0,1fr)] min-[1300px]:grid-cols-2">
            <div className="flex bg-base min-[1300px]:hidden">
              {TABS.map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)} className={`px-3 py-1 ${tab === t ? 'bg-panel text-bright' : ''}`}>
                  {t}
                </button>
              ))}
            </div>
            <div className={`min-h-0 bg-panel ${tab === 'Curves' ? '' : 'max-[1299px]:hidden'}`}><Curves {...tools} /></div>
            <div className={`min-h-0 bg-panel ${tab === 'Scopes' ? '' : 'max-[1299px]:hidden'}`}><Scopes /></div>
          </section>
        </div>
      ) : (
        <p className="grid place-items-center bg-panel">Move the playhead over a clip to grade it</p>
      )}
    </div>
  );
}
