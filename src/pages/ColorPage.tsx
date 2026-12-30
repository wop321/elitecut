import { useEffect, useRef, useState } from 'react';
import { player } from '../engine/player';
import { isNeutral, neutralGrade } from '../model/look';
import { findAsset, updateClips } from '../model/ops';
import type { Clip, Grade, Project } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Gallery, GradeActions, GradedBadge } from '../ui/ColorGallery';
import { ColorNodes } from '../ui/ColorNodes';
import { Shot, useClipPicture, useStripPicture } from '../ui/ColorThumbs';
import { Curves, Primaries, Scopes } from '../ui/ColorTools';
import { timecode } from '../ui/format';
import { Preview } from '../ui/Preview';
import { useTarget } from '../ui/useTarget';

function StripClip({ clip, number, track, current }: { clip: Clip; number: number; track: string; current: boolean }) {
  const fps = useEditor((s) => s.project.settings.fps);
  const name = useEditor((s) => findAsset(s.project, clip.assetId)?.name);
  const picture = useStripPicture(clip);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) ref.current!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  return (
    <li className="w-26 shrink-0 [@media(min-height:800px)]:w-30">
      <button
        ref={ref}
        aria-pressed={current}
        title={name}
        onClick={() => {
          player.seek(clip.start);
          editor().select([clip.id]);
        }}
        className={`block w-full outline-1 ${current ? 'bg-raised text-bright outline-mark' : 'bg-base outline-black hover:text-bright'}`}
      >
        <span className="flex h-4 items-center justify-between px-1 text-[10px] tabular-nums">
          <span className="font-semibold">{String(number).padStart(2, '0')}</span>
          {timecode(clip.inPoint, fps)}
        </span>
        <span className="relative block">
          <Shot picture={picture} effects={clip.effects} grade={clip.grade} />
          <span className="absolute bottom-0 left-0 max-w-[70%] truncate bg-black/75 px-1 text-[10px] text-bright">{track}</span>
          {!isNeutral(clip.grade) && <GradedBadge />}
        </span>
      </button>
    </li>
  );
}

/** Every video clip in order, to jump between shots. */
function ClipStrip({ current }: { current: Clip | null }) {
  const tracks = useEditor((s) => s.project.tracks);
  const clips = tracks
    .filter((t) => t.kind === 'video')
    .flatMap((t) => t.clips.map((clip) => ({ clip, track: t.name })))
    .sort((a, b) => a.clip.start - b.clip.start);
  return (
    <ul aria-label="Clips" className="flex min-h-19 gap-1.5 overflow-x-auto bg-panel px-2 py-1.5">
      {clips.map(({ clip, track }, i) => (
        <StripClip key={clip.id} clip={clip} number={i + 1} track={track} current={clip.id === current?.id} />
      ))}
    </ul>
  );
}

const TABS = ['Curves', 'Scopes'] as const;

export function ColorPage() {
  const clip = useTarget();
  const picture = useClipPicture(clip);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Curves');
  const [neutral] = useState(neutralGrade);
  const grade = clip?.grade ?? neutral;
  const edit = (patch: Partial<Grade>) => (p: Project) =>
    clip ? updateClips(p, [clip.id], (c) => ({ ...c, grade: { ...(c.grade ?? neutralGrade()), ...patch } })) : p;
  const tools = { grade, edit };
  const shown = { ...tools, picture, effects: clip?.effects };

  /** Side by side each panel has a name; on narrow screens the names become tabs. */
  const title = (name: string) => (
    <>
      <h2 className="max-[1299px]:hidden">{name}</h2>
      <span className="flex gap-3 min-[1300px]:hidden">
        {TABS.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)} className={tab === t ? 'text-bright' : 'text-dim hover:text-bright'}>
            {t}
          </button>
        ))}
      </span>
    </>
  );

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto_clamp(272px,41%,390px)] gap-px bg-line">
      <div className="grid min-h-0 grid-cols-[clamp(180px,14vw,250px)_minmax(0,1fr)_clamp(230px,21vw,380px)] grid-rows-[minmax(0,1fr)] gap-px">
        <Gallery {...shown} disabled={!clip} />
        <Preview />
        <ColorNodes clip={clip} picture={picture} />
      </div>
      <ClipStrip current={clip} />
      {clip ? (
        <div
          key={clip.id}
          className="grid min-h-0 grid-cols-[minmax(0,62fr)_minmax(0,38fr)] grid-rows-[minmax(0,1fr)] gap-px min-[1300px]:grid-cols-[minmax(0,48fr)_minmax(0,26fr)_minmax(0,26fr)]"
        >
          <section aria-label="Primaries" className="flex min-h-0 flex-col bg-panel">
            <div className="panel-title pr-1.5">
              <h2>Primaries</h2>
              <GradeActions {...tools} />
            </div>
            <Primaries {...tools} />
          </section>
          <section aria-label="Curves" className={`min-h-0 ${tab === 'Curves' ? '' : 'max-[1299px]:hidden'}`}>
            <Curves {...shown} title={title('Curves')} />
          </section>
          <section aria-label="Scopes" className={`min-h-0 ${tab === 'Scopes' ? '' : 'max-[1299px]:hidden'}`}>
            <Scopes title={title('Scopes')} />
          </section>
        </div>
      ) : (
        <p className="grid place-items-center bg-panel">Move the playhead over a clip to grade it</p>
      )}
    </div>
  );
}
