import { useEffect, useRef, useState } from 'react';
import { player } from '../engine/player';
import { clipDuration, clipEnd, findAsset, findClip } from '../model/ops';
import type { Clip } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Browser, Thumb } from '../ui/Browser';
import { Tool } from '../ui/controls';
import { Section } from '../ui/fields';
import { timecode } from '../ui/format';
import { EffectControls } from '../ui/Inspector';
import { Preview } from '../ui/Preview';
import { MaskControls } from '../ui/SmartMask';
import { useTarget } from '../ui/useTarget';
import { Facts } from './Facts';
import { NodeGraph } from './NodeGraph';

/** Every picture clip in timeline order, to step between them. */
function ClipStrip({ current }: { current: Clip | null }) {
  const project = useEditor((s) => s.project);
  const list = useRef<HTMLUListElement>(null);
  const clips = project.tracks
    .filter((t) => t.kind !== 'audio')
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start);
  const at = clips.findIndex((c) => c.id === current?.id);

  useEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current?.id]);

  const open = (clip: Clip) => {
    const { playhead, select } = editor();
    select([clip.id]);
    if (playhead < clip.start || playhead >= clipEnd(clip)) player.seek(clip.start);
  };
  return (
    <nav aria-label="Clips" className="flex h-8 min-w-0 items-center bg-base">
      <Tool icon="prevEdit" size={14} label="Previous clip" disabled={at < 1} onClick={() => open(clips[at - 1])} />
      <Tool icon="nextEdit" size={14} label="Next clip" disabled={at === clips.length - 1} onClick={() => open(clips[at + 1])} />
      <ul ref={list} className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
        {clips.map((c, i) => {
          const asset = findAsset(project, c.assetId);
          const name = asset?.name ?? c.text?.content ?? '';
          const count = c.effects?.length;
          return (
            <li key={c.id} className="shrink-0">
              <button
                aria-pressed={i === at}
                title={`${name}\n${timecode(c.start, project.settings.fps)}`}
                onClick={() => open(c)}
                className={`flex h-6 max-w-44 items-center gap-1.5 rounded-xs border pr-2 text-[11px] hover:text-bright ${
                  i === at ? 'border-mark text-bright' : 'border-line bg-panel'
                }`}
              >
                {asset && <span className="w-9 shrink-0"><Thumb asset={asset} /></span>}
                <span className={`truncate ${asset ? '' : 'pl-2'}`}>{name}</span>
                {!!count && (
                  <span className="text-dim tabular-nums" title={count === 1 ? '1 effect' : `${count} effects`}>{count}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SourceInfo({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project);
  const { fps } = project.settings;
  const asset = findAsset(project, clip.assetId);
  const timed = asset && asset.kind !== 'image';
  return (
    <Section title={clip.text ? 'Title' : 'Source'}>
      <Facts
        rows={[
          ['File', asset?.name],
          ['Text', clip.text?.content],
          ['Frame size', asset && `${asset.width}×${asset.height}`],
          ['Used from', timed && timecode(clip.inPoint, fps)],
          ['Used to', timed && timecode(clip.outPoint, fps)],
          ['File length', timed && timecode(asset.duration, fps)],
        ]}
      />
    </Section>
  );
}

function OutputInfo({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project);
  const { width, height, fps } = project.settings;
  return (
    <Section title="Output">
      <Facts
        rows={[
          ['Track', findClip(project, clip.id)?.track.name],
          ['Start', timecode(clip.start, fps)],
          ['End', timecode(clipEnd(clip), fps)],
          ['Length', timecode(clipDuration(clip), fps)],
          ['Frame size', `${width}×${height}`],
          ['Frame rate', `${fps} fps`],
        ]}
      />
    </Section>
  );
}

function NodeInspector({ clip, node }: { clip: Clip; node: string }) {
  const effects = clip.effects ?? [];
  const index = effects.findIndex((e) => e.id === node);
  return (
    <aside aria-label="Node settings" className="flex min-h-0 flex-col bg-panel">
      <h2 className="panel-title">
        <span className="flex-1">Inspector</span>
        {index >= 0 && <span className="text-[11px] text-ink tabular-nums">Effect {index + 1} of {effects.length}</span>}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <MaskControls clip={clip} />
        {index >= 0 && <EffectControls key={node} clip={clip} effect={effects[index]} />}
        {node === 'source' && <SourceInfo clip={clip} />}
        {node === 'output' && <OutputInfo clip={clip} />}
        {node === 'grade' && (
          <Section title="Color">
            <button className="btn mx-3 rounded-xs!" onClick={() => editor().set({ page: 'color' })}>Open on the Color page</button>
          </Section>
        )}
      </div>
    </aside>
  );
}

export function FusionPage() {
  const clip = useTarget();
  const browser = useEditor((s) => s.browser);
  const [selectedId, select] = useState<string>();
  const effects = clip?.effects ?? [];
  const known =
    selectedId === 'source' ||
    selectedId === 'output' ||
    (selectedId === 'grade' && clip?.grade) ||
    effects.some((e) => e.id === selectedId);
  const node = known ? selectedId! : (effects.at(-1)?.id ?? 'source');

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_clamp(260px,21vw,340px)] gap-px bg-line">
      <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,60fr)_minmax(0,40fr)_auto] gap-px">
        <div className={`grid min-h-0 gap-px ${browser ? 'grid-cols-[minmax(0,35fr)_minmax(0,65fr)]' : 'grid-cols-[minmax(0,1fr)]'}`}>
          {browser && <Browser />}
          <Preview />
        </div>
        {clip ? (
          <NodeGraph key={clip.id} clip={clip} selected={node} onSelect={select} />
        ) : (
          <p className="grid place-items-center bg-[#171719] text-dim">No clip at the playhead</p>
        )}
        <ClipStrip current={clip} />
      </div>
      {clip ? (
        <NodeInspector clip={clip} node={node} />
      ) : (
        <aside aria-label="Node settings" className="bg-panel">
          <h2 className="panel-title">Inspector</h2>
        </aside>
      )}
    </div>
  );
}
