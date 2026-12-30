import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { EFFECTS, createEffect, isNeutral } from '../model/look';
import { findAsset, updateClips } from '../model/ops';
import type { Clip, Effect, EffectType } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Thumb } from '../ui/Browser';
import { Group, Tool } from '../ui/controls';

const WIDTH = 132;
const PITCH = 176;
/** Header, and the height of one line in the body. */
const HEAD = 22;
const LINE = 15;
const ZOOM = [0.3, 2] as const;

/** 'source', 'grade' and 'output' are fixed; anything else is an effect's id. */
export type NodeId = string;

const editEffects = (clip: Clip, fn: (list: Effect[]) => Effect[]) =>
  editor().commit((p) => updateClips(p, [clip.id], (c) => ({ ...c, effects: fn(c.effects ?? []) })));

const move = (list: Effect[], id: string, to: number) => {
  const moved = list.find((e) => e.id === id);
  if (!moved) return list;
  const next = list.filter((e) => e !== moved);
  next.splice(to, 0, moved);
  return next;
};

/** What a node shows under its name: its first settings. */
const summary = (e: Effect): [string, string][] =>
  EFFECTS[e.type].params
    .slice(0, 2)
    .map((q) => [q.name, String(Math.round(e.params[q.key] ?? q.value))]);

interface NodeView {
  id: NodeId;
  name: string;
  x: number;
  height: number;
  effect?: Effect;
  ports: 'in' | 'out' | 'both';
}

interface Props {
  clip: Clip;
  selected: NodeId;
  onSelect(id: NodeId): void;
}

export function NodeGraph({ clip, selected, onSelect }: Props) {
  const project = useEditor((s) => s.project);
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  /** Null keeps the whole chain in view. */
  const [camera, setCamera] = useState<{ x: number; y: number; k: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; to: number } | null>(null);

  const asset = findAsset(project, clip.assetId);
  const effects = clip.effects ?? [];
  const order = drag ? move(effects, drag.id, drag.to) : effects;
  const index = effects.findIndex((e) => e.id === selected);

  const nodes: NodeView[] = [];
  const push = (node: Omit<NodeView, 'x'>) => nodes.push({ ...node, x: nodes.length * PITCH });
  push({ id: 'source', name: clip.text ? 'Title' : 'Source', height: HEAD + Math.round((WIDTH * 9) / 16), ports: 'out' });
  for (const effect of order) {
    const lines = Math.min(2, EFFECTS[effect.type].params.length);
    push({ id: effect.id, name: EFFECTS[effect.type].name, height: HEAD + 10 + lines * LINE, effect, ports: 'both' });
    if (drag?.id === effect.id) nodes.at(-1)!.x = drag.x;
  }
  if (!isNeutral(clip.grade)) push({ id: 'grade', name: 'Color', height: HEAD + 10 + LINE, ports: 'both' });
  push({ id: 'output', name: 'Output', height: HEAD + 10 + LINE * 2, ports: 'in' });

  // Elements keep their order during a drag, as moving the held one would end it.
  const rank = ({ id, effect }: NodeView) => (id === 'source' ? -1 : effect ? effects.indexOf(effect) : effects.length);
  const stable = [...nodes].sort((a, b) => rank(a) - rank(b));

  const span = (nodes.length - 1) * PITCH + WIDTH;
  const fitted = Math.min(1, Math.max(ZOOM[0], (box.width - 48) / span));
  const view = camera ?? {
    k: fitted,
    x: Math.max(24, (box.width - span * fitted) / 2),
    y: box.height / 2,
  };

  useEffect(() => {
    const el = canvas.current!;
    const resize = new ResizeObserver(() => setBox({ width: el.clientWidth, height: el.clientHeight }));
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  const zoomAt = (factor: number, px = box.width / 2, py = box.height / 2) => {
    const k = Math.min(ZOOM[1], Math.max(ZOOM[0], view.k * factor));
    const by = k / view.k;
    setCamera({ k, x: px - (px - view.x) * by, y: py - (py - view.y) * by });
  };
  const zoomRef = useRef(zoomAt);
  useEffect(() => {
    zoomRef.current = zoomAt;
  });
  useEffect(() => {
    const el = canvas.current!;
    // React's wheel events are passive, so they cannot stop the page zooming.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { left, top } = el.getBoundingClientRect();
      zoomRef.current(Math.exp(-e.deltaY * 0.001), e.clientX - left, e.clientY - top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const pan = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 1 || (e.target as HTMLElement).closest('[data-node]')) return;
    const el = e.currentTarget;
    const { clientX, clientY } = e;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => setCamera({ ...view, x: view.x + m.clientX - clientX, y: view.y + m.clientY - clientY });
    el.onlostpointercapture = () => {
      el.onpointermove = null;
      el.onlostpointercapture = null;
    };
  };

  const dragNode = (e: PointerEvent<HTMLButtonElement>, node: NodeView) => {
    if (e.button !== 0) return;
    onSelect(node.id);
    if (!node.effect) return;
    const el = e.currentTarget;
    const { clientX } = e;
    const from = effects.indexOf(node.effect);
    let to = from;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => {
      const dx = (m.clientX - clientX) / view.k;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      const x = Math.max(PITCH / 2, Math.min((effects.length + 0.5) * PITCH, node.x + dx));
      to = Math.max(0, Math.min(effects.length - 1, Math.round(x / PITCH) - 1));
      setDrag({ id: node.id, x, to });
    };
    const finish = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      el.onlostpointercapture = null;
      setDrag(null);
    };
    el.onpointerup = () => {
      if (moved && to !== from) editEffects(clip, (list) => move(list, node.id, to));
      finish();
    };
    el.onlostpointercapture = finish;
  };

  const add = (type: EffectType) => {
    const effect = createEffect(type);
    const at = selected === 'source' ? 0 : index < 0 ? effects.length : index + 1;
    editEffects(clip, (list) => list.toSpliced(at, 0, effect));
    editor().select([clip.id]);
    onSelect(effect.id);
  };
  const remove = () => {
    if (index < 0) return;
    onSelect(effects[index + 1]?.id ?? effects[index - 1]?.id ?? 'source');
    editEffects(clip, (list) => list.filter((e) => e.id !== selected));
    // Keep focus here, so pressing Delete again never reaches the timeline.
    root.current?.focus();
  };

  const wire = (a: NodeView, b: NodeView) => {
    const from = a.x + WIDTH + 4;
    const to = b.x - 4;
    const bend = Math.max(16, Math.abs(to - from) / 2);
    const [ay, by] = [a, b].map((n) => (n.id === drag?.id ? 14 : 0));
    return `M${from} ${ay}C${from + bend} ${ay} ${to - bend} ${by} ${to} ${by}`;
  };

  const body = (node: NodeView) => {
    if (node.effect) {
      return summary(node.effect).map(([name, value]) => (
        <span key={name} className="flex justify-between gap-2">
          <span className="truncate">{name}</span>
          <span className="tabular-nums">{value}</span>
        </span>
      ));
    }
    if (node.id === 'grade') return <span>Grade</span>;
    const { width, height, fps } = project.settings;
    return (
      <>
        <span className="block tabular-nums">{width}×{height}</span>
        <span className="block tabular-nums">{fps} fps</span>
      </>
    );
  };

  return (
    <section
      ref={root}
      tabIndex={-1}
      aria-label="Nodes"
      className="flex min-h-0 min-w-0 flex-col bg-base outline-none"
      onKeyDown={(e) => {
        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
        e.preventDefault();
        e.stopPropagation();
        remove();
      }}
    >
      <div className="flex h-7.5 shrink-0 items-center border-b border-line">
        <div role="toolbar" aria-label="Add node" className="flex min-w-0 flex-1 items-center overflow-x-auto px-1.5 [scrollbar-width:none]">
          <span aria-hidden="true" className="shrink-0 px-1.5 text-[11px] text-dim">Add node</span>
          {(Object.keys(EFFECTS) as EffectType[]).map((type) => (
            <button
              key={type}
              className="h-6 shrink-0 rounded-xs px-2 text-[11px] hover:bg-raised hover:text-bright"
              title={`Add ${EFFECTS[type].name} after the selected node`}
              onClick={() => add(type)}
            >
              {EFFECTS[type].name}
            </button>
          ))}
        </div>
        <Group end>
          <Tool icon="stepBack" size={16} label="Move node earlier" disabled={index < 1} onClick={() => editEffects(clip, (l) => move(l, selected, index - 1))} />
          <Tool icon="stepForward" size={16} label="Move node later" disabled={index < 0 || index === effects.length - 1} onClick={() => editEffects(clip, (l) => move(l, selected, index + 1))} />
          <Tool icon="trash" size={16} label="Delete node" shortcut="Del" disabled={index < 0} onClick={remove} />
        </Group>
        <Group end>
          <Tool icon="zoomOut" size={16} label="Zoom out" onClick={() => zoomAt(1 / 1.25)} />
          <Tool icon="zoomIn" size={16} label="Zoom in" onClick={() => zoomAt(1.25)} />
          <button className="h-6 px-1.5 text-[11px] tabular-nums hover:text-bright" title="Fit all nodes in view" onClick={() => setCamera(null)}>
            Fit
          </button>
        </Group>
      </div>
      <div
        ref={canvas}
        onPointerDown={pan}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-[#171719] active:cursor-grabbing"
        style={{
          backgroundImage: 'linear-gradient(#202024 1px, transparent 1px), linear-gradient(90deg, #202024 1px, transparent 1px)',
          backgroundSize: `${22 * view.k}px ${22 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
      >
        <div className="absolute origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg aria-hidden="true" className="absolute overflow-visible" width="1" height="1">
            {nodes.slice(1).map((node, i) => (
              <path key={node.id} d={wire(nodes[i], node)} fill="none" stroke="#85858f" strokeWidth="1.5" />
            ))}
          </svg>
          {stable.map((node) => {
            const on = selected === node.id;
            const held = drag?.id === node.id;
            const off = node.effect && !node.effect.enabled;
            return (
              <div
                key={node.id}
                data-node
                className={`absolute ${held ? 'z-10' : ''}`}
                style={{ left: node.x, top: -node.height / 2 + (held ? 14 : 0), width: WIDTH, height: node.height }}
              >
                <button
                  aria-pressed={on}
                  aria-label={`${node.name} node${off ? ', off' : ''}`}
                  title={node.id === 'grade' ? 'Double-click to open the Color page' : undefined}
                  onPointerDown={(e) => dragNode(e, node)}
                  onClick={() => onSelect(node.id)}
                  onDoubleClick={() => node.id === 'grade' && editor().set({ page: 'color' })}
                  className={`flex h-full w-full flex-col overflow-hidden rounded-xs border text-left ${
                    on ? 'border-mark' : 'border-[#55555e] hover:border-[#85858f]'
                  } ${off ? 'bg-base' : 'bg-panel'}`}
                >
                  <span
                    className={`flex h-[21px] w-full shrink-0 items-center px-2 ${on ? 'bg-mark font-semibold text-[#17171a]' : off ? 'text-dim' : 'bg-raised text-bright'}`}
                  >
                    <span className="truncate">{node.name}</span>
                  </span>
                  {node.id === 'source' ? (
                    <span className="grid min-h-0 w-full flex-1 place-items-center overflow-hidden bg-black">
                      {asset ? <Thumb asset={asset} /> : <span className="line-clamp-3 px-2 text-center text-[11px]">{clip.text?.content}</span>}
                    </span>
                  ) : (
                    <span className={`w-full px-2 py-1 text-[11px] leading-[15px] ${off ? 'text-dim' : ''}`}>{body(node)}</span>
                  )}
                </button>
                {node.effect && (
                  <button
                    role="switch"
                    aria-checked={node.effect.enabled}
                    aria-label={`${node.name} on`}
                    title={off ? 'Turn on' : 'Turn off'}
                    className="switch absolute! top-1.5 right-2"
                    onClick={() =>
                      editEffects(clip, (l) => l.map((e) => (e.id === node.id ? { ...e, enabled: !e.enabled } : e)))
                    }
                  />
                )}
                {(['in', 'out'] as const).map((port) =>
                  node.ports === port || node.ports === 'both' ? (
                    <span
                      key={port}
                      aria-hidden="true"
                      className={`pointer-events-none absolute top-1/2 size-2 -translate-y-1/2 rounded-full border border-[#171719] bg-[#b4b4ba] ${port === 'in' ? '-left-1' : '-right-1'}`}
                    />
                  ) : null,
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
