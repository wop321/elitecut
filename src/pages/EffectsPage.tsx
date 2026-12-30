import { useState } from 'react';
import { findAsset, updateClips } from '../model/ops';
import { EFFECTS, isNeutral } from '../model/look';
import type { Clip, Effect } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Browser } from '../ui/Browser';
import { Tool } from '../ui/controls';
import { EffectControls } from '../ui/Inspector';
import { Preview } from '../ui/Preview';
import { useTarget } from '../ui/useTarget';

const NODE = 'flex h-14 w-34 shrink-0 flex-col justify-center rounded-md border px-3 text-left';

const Wire = () => <span aria-hidden="true" className="h-0.5 w-8 shrink-0 bg-[#5a5a64]" />;

/** The clip's picture flows left to right through each node. */
function NodeGraph({ clip, selected, onSelect }: {
  clip: Clip;
  selected?: Effect;
  onSelect(id: string): void;
}) {
  const project = useEditor((s) => s.project);
  const effects = clip.effects ?? [];
  const reorder = (id: string, to: number) =>
    editor().commit((p) =>
      updateClips(p, [clip.id], (c) => {
        const list = [...(c.effects ?? [])];
        const from = list.findIndex((e) => e.id === id);
        if (from < 0 || to < 0 || to >= list.length) return c;
        list.splice(to, 0, ...list.splice(from, 1));
        return { ...c, effects: list };
      }),
    );
  const index = effects.findIndex((e) => e.id === selected?.id);

  return (
    <section aria-label="Nodes" className="flex min-h-0 min-w-0 flex-col bg-base">
      <div className="flex h-8.5 shrink-0 items-center border-b border-line px-3.5">
        <h2 className="mr-auto text-bright">Nodes</h2>
        <Tool icon="stepBack" label="Move node earlier" disabled={index < 1} onClick={() => reorder(selected!.id, index - 1)} />
        <Tool icon="stepForward" label="Move node later" disabled={index < 0 || index === effects.length - 1} onClick={() => reorder(selected!.id, index + 1)} />
      </div>
      <div className="flex min-h-0 flex-1 items-center overflow-x-auto bg-[#1d1d21] bg-[radial-gradient(#303037_1px,transparent_1px)] [background-size:18px_18px] px-6">
        <div className={`${NODE} border-[#3f6f9f] bg-[#26384b]`}>
          <span className="text-xs text-dim">Source</span>
          <span className="truncate text-bright">{clip.text ? 'Title' : findAsset(project, clip.assetId)?.name}</span>
        </div>
        {effects.map((e, i) => (
          <div key={e.id} className="flex shrink-0 items-center">
            <Wire />
            <button
              draggable
              onDragStart={(d) => d.dataTransfer.setData('text/x-node', e.id)}
              onDragOver={(d) => d.dataTransfer.types.includes('text/x-node') && d.preventDefault()}
              onDrop={(d) => {
                d.preventDefault();
                reorder(d.dataTransfer.getData('text/x-node'), i);
              }}
              aria-pressed={selected?.id === e.id}
              onClick={() => onSelect(e.id)}
              className={`${NODE} bg-raised hover:text-bright ${selected?.id === e.id ? 'border-mark' : 'border-[#5a5a64]'} ${e.enabled ? '' : 'opacity-45'}`}
            >
              <span className="text-xs text-dim">{e.enabled ? 'Effect' : 'Off'}</span>
              <span className="text-bright">{EFFECTS[e.type].name}</span>
            </button>
          </div>
        ))}
        {!isNeutral(clip.grade) && (
          <>
            <Wire />
            <button className={`${NODE} border-[#5a5a64] bg-raised hover:text-bright`} onClick={() => editor().set({ page: 'color' })}>
              <span className="text-xs text-dim">Color</span>
              <span className="text-bright">Grade</span>
            </button>
          </>
        )}
        <Wire />
        <div className={`${NODE} border-[#4f8a62] bg-[#263d2e]`}>
          <span className="text-xs text-dim">Output</span>
          <span className="text-bright">Timeline</span>
        </div>
      </div>
    </section>
  );
}

export function EffectsPage() {
  const clip = useTarget();
  const browser = useEditor((s) => s.browser);
  const [selectedId, select] = useState<string>();
  const effects = clip?.effects ?? [];
  const selected = effects.find((e) => e.id === selectedId) ?? effects.at(-1);

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_clamp(220px,22vw,320px)] gap-px bg-line">
      <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,62fr)_minmax(0,38fr)] gap-px">
        <div className={`grid min-h-0 gap-px ${browser ? 'grid-cols-[minmax(0,35fr)_minmax(0,65fr)]' : ''}`}>
          {browser && <Browser />}
          <Preview />
        </div>
        {clip ? (
          <NodeGraph clip={clip} selected={selected} onSelect={select} />
        ) : (
          <p className="grid place-items-center bg-base">Move the playhead over a clip to build effects on it</p>
        )}
      </div>
      <aside aria-label="Node settings" className="min-h-0 overflow-y-auto bg-panel">
        {clip && selected ? (
          <EffectControls key={selected.id} clip={clip} effect={selected} />
        ) : (
          <p className="p-4 text-center">Add an effect to see its settings</p>
        )}
      </aside>
    </div>
  );
}
