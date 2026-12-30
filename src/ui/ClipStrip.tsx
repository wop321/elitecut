import { useEffect, useRef } from 'react';
import { player } from '../engine/player';
import { isNeutral } from '../model/look';
import { findAsset } from '../model/ops';
import type { Clip } from '../model/types';
import { editor, useEditor } from '../state/store';
import { GradedBadge } from './ColorGallery';
import { Shot, useStripPicture } from './ColorThumbs';

function StripClip({ clip, number, track, current }: { clip: Clip; number: number; track: string; current: boolean }) {
  const name = useEditor((s) => findAsset(s.project, clip.assetId)?.name) ?? clip.text?.content.split('\n')[0];
  const picture = useStripPicture(clip);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) ref.current!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  return (
    <li className="w-25.5 shrink-0">
      <button
        ref={ref}
        aria-pressed={current}
        title={name}
        onClick={() => {
          player.seek(clip.start);
          editor().select([clip.id]);
        }}
        className={`block w-full ${current ? 'text-bright' : 'text-dim hover:text-bright'}`}
      >
        <span className="flex h-5 items-center justify-between pr-0.5 text-[11px] tabular-nums">
          <span className="rounded-[2px] bg-[#1a1b1d] px-1 text-bright">{String(number).padStart(2, '0')}</span>
          {track}
        </span>
        <span className={`relative block overflow-hidden rounded-[3px] border-2 ${current ? 'border-mark' : 'border-transparent'}`}>
          <Shot picture={picture} effects={clip.effects} grade={clip.grade} />
          {!isNeutral(clip.grade) && <GradedBadge />}
        </span>
        <span className="block h-4.5 truncate text-left text-[11.5px] leading-4.5">{name}</span>
      </button>
    </li>
  );
}

/** Every picture clip in order, to jump between shots. */
export function ClipStrip({ current }: { current: Clip | null }) {
  const tracks = useEditor((s) => s.project.tracks);
  const films = tracks.filter((t) => t.kind === 'video');
  const clips = films
    .flatMap((t, i) => t.clips.map((clip) => ({ clip, track: `V${films.length - i}` })))
    .sort((a, b) => a.clip.start - b.clip.start);
  return (
    <ul aria-label="Clips" className="flex h-26.5 shrink-0 gap-1.5 overflow-x-auto overflow-y-hidden bg-panel px-1.5 pt-1">
      {clips.map(({ clip, track }, i) => (
        <StripClip key={clip.id} clip={clip} number={i + 1} track={track} current={clip.id === current?.id} />
      ))}
    </ul>
  );
}
