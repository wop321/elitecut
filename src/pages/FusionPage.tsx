import { useEffect, useRef, useState } from 'react';
import { player } from '../engine/player';
import { clipDuration, clipEnd, findAsset, findClip } from '../model/ops';
import type { Clip } from '../model/types';
import { useEditor } from '../state/store';
import { openPage } from '../app/actions';
import { EFFECTS } from '../model/look';
import { Browser } from '../ui/Browser';
import { ClipStrip } from '../ui/ClipStrip';
import { Shot, useClipPicture } from '../ui/ColorThumbs';
import { Section } from '../ui/fields';
import { timecode } from '../ui/format';
import { EffectControls } from '../ui/Inspector';
import { PlayButtons, Preview, Speaker } from '../ui/Preview';
import { MaskControls } from '../ui/SmartMask';
import { useTarget } from '../ui/useTarget';
import { Facts } from './Facts';
import { NodeGraph } from './NodeGraph';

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
            <button className="btn mx-3" onClick={() => openPage('color')}>Open on the Color page</button>
          </Section>
        )}
      </div>
    </aside>
  );
}

/** The clip's own frames, to drag through. */
function FrameRuler({ clip }: { clip: Clip }) {
  const { fps } = useEditor((s) => s.project.settings);
  const playhead = useEditor((s) => s.playhead);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const resize = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    resize.observe(box.current!);
    return () => resize.disconnect();
  }, []);
  const last = Math.max(1, Math.round((clipDuration(clip) / 1e6) * fps) - 1);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((n) => (n / last) * width >= 28) ?? 5000;
  const now = ((playhead - clip.start) / 1e6) * fps;
  const at = (frame: number) => `${(frame / last) * 100}%`;
  return (
    <div className="relative h-8 shrink-0 border-t border-line bg-base px-1">
      <div ref={box} className="relative h-full border-x-2 border-[#d0a73a]">
        {Array.from({ length: Math.floor(last / step) + 1 }, (_, i) => (
          <span key={i} className="absolute top-0.5 h-6 border-l border-[#54555b] pt-1.5 pl-1 text-[10.5px] leading-none text-dim tabular-nums" style={{ left: at(i * step) }}>
            {i * step}
          </span>
        ))}
        {now >= 0 && now <= last + 1 && <span className="absolute inset-y-0 w-0.5 bg-mark" style={{ left: at(Math.min(last, now)) }} />}
        <input
          type="range"
          aria-label="Frame"
          className="absolute inset-0 h-full w-full opacity-0"
          min={0}
          max={last}
          step={1}
          value={Math.max(0, Math.min(last, Math.round(now)))}
          onChange={(e) => player.seek(clip.start + Math.round((e.target.valueAsNumber / fps) * 1e6))}
        />
      </div>
    </div>
  );
}

function FrameTransport({ clip }: { clip: Clip }) {
  const { fps } = useEditor((s) => s.project.settings);
  const playhead = useEditor((s) => s.playhead);
  const frames = (time: number) => Math.round((time / 1e6) * fps).toFixed(1);
  const field = 'value grid w-12.5 place-items-center text-bright';
  return (
    <div className="grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-y border-line bg-base px-5">
      <span className="flex items-center gap-2.5">
        <span className={field} title="First frame">0.0</span>
        <span className={field} title="Last frame">{frames(clipDuration(clip) - 1e6 / fps)}</span>
        <Speaker />
      </span>
      <PlayButtons />
      <span className="flex justify-end">
        <span className={`${field} w-17! text-[14px]`} title="Current frame">{frames(playhead - clip.start)}</span>
      </span>
    </div>
  );
}

/** The picture as it leaves the selected node. */
function NodeViewer({ clip, node }: { clip: Clip | null; node: string }) {
  const picture = useClipPicture(clip);
  const effects = clip?.effects ?? [];
  const index = effects.findIndex((e) => e.id === node);
  const done = node === 'grade' || node === 'output';
  const name = index >= 0 ? EFFECTS[effects[index].type].name : done ? 'MediaOut1' : 'MediaIn1';
  return (
    <section aria-label="Node viewer" className="flex min-h-0 min-w-0 flex-col bg-base">
      <h2 className="panel-title justify-center">{name}</h2>
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-well [container-type:size]">
        {clip && (
          <div style={{ width: 'min(100cqw, 177.8cqh)' }}>
            <Shot picture={picture} effects={effects} upTo={done ? undefined : index + 1} grade={done ? clip.grade : undefined} />
          </div>
        )}
      </div>
    </section>
  );
}

export function FusionPage() {
  const clip = useTarget();
  const browser = useEditor((s) => s.browser);
  const inspector = useEditor((s) => s.side === 'inspector');
  const hidden = useEditor((s) => s.hidden);
  const [selectedId, select] = useState<string>();
  const effects = clip?.effects ?? [];
  const known =
    selectedId === 'source' ||
    selectedId === 'output' ||
    (selectedId === 'grade' && clip?.grade) ||
    effects.some((e) => e.id === selectedId);
  const node = known ? selectedId! : (effects.at(-1)?.id ?? 'source');
  const nodes = !hidden.includes('fusion.nodes');

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={{ gridTemplateColumns: `minmax(0,1fr)${inspector ? ' minmax(260px,27.3%)' : ''}` }}>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className={`grid min-h-0 grid-rows-[minmax(0,1fr)] gap-px ${nodes ? 'flex-[340]' : 'flex-1'} ${browser ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-2'}`}>
          {browser && <Browser />}
          <NodeViewer clip={clip} node={node} />
          <Preview kind="fusion" />
        </div>
        {clip && <FrameRuler clip={clip} />}
        {clip && <FrameTransport clip={clip} />}
        {nodes && (
          <div className="grid min-h-0 flex-[262] grid-rows-[minmax(0,1fr)]">
            {clip ? (
              <NodeGraph key={clip.id} clip={clip} selected={node} onSelect={select} />
            ) : (
              <p className="nothing bg-panel">No clip at the playhead</p>
            )}
          </div>
        )}
        {!hidden.includes('fusion.clips') && <ClipStrip current={clip} />}
      </div>
      {inspector && (clip ? (
        <NodeInspector clip={clip} node={node} />
      ) : (
        <aside aria-label="Node settings" className="flex flex-col bg-panel">
          <h2 className="panel-title">Inspector</h2>
          <p className="nothing">Nothing to inspect</p>
        </aside>
      ))}
    </div>
  );
}
