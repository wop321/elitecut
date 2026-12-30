import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { EFFECTS, createEffect, isNeutral } from '../model/look';
import { findAsset, updateClips } from '../model/ops';
import type { Clip, Effect, EffectType } from '../model/types';
import { editor, useEditor } from '../state/store';
import { openPage } from '../app/actions';
import { Tool } from '../ui/controls';
import type { IconName } from '../ui/Icon';

const WIDTH = 132;
/** The least distance between nodes. */
const MIN_PITCH = 190;
const HEIGHT = 28;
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

const ICONS: Record<EffectType, IconName> = {
  crop: 'safe',
  blur: 'color',
  glow: 'marker',
  sharpen: 'diamond',
  pixelate: 'grid',
  split: 'bars',
  grain: 'more',
  vignette: 'wheels',
  mirror: 'flipH',
  key: 'picture',
};

interface NodeView {
  id: NodeId;
  name: string;
  x: number;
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

  // A short chain spreads over the width, as its ends sit at the sides.
  const count = effects.length + (isNeutral(clip.grade) ? 2 : 3);
  const PITCH = Math.max(MIN_PITCH, (box.width - WIDTH - 140) / (count - 1));

  const nodes: NodeView[] = [];
  const push = (node: Omit<NodeView, 'x'>) => nodes.push({ ...node, x: nodes.length * PITCH });
  push({ id: 'source', name: asset?.name ?? 'Title', ports: 'out' });
  for (const effect of order) {
    push({ id: effect.id, name: EFFECTS[effect.type].name, effect, ports: 'both' });
    if (drag?.id === effect.id) nodes.at(-1)!.x = drag.x;
  }
  if (!isNeutral(clip.grade)) push({ id: 'grade', name: 'Color', ports: 'both' });
  push({ id: 'output', name: 'MediaOut1', ports: 'in' });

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
    const from = a.x + WIDTH + 8;
    const to = b.x - 9;
    const bend = Math.max(16, Math.abs(to - from) / 2);
    const [ay, by] = [a, b].map((n) => (n.id === drag?.id ? 14 : 0));
    return `M${from} ${ay}C${from + bend} ${ay} ${to - bend} ${by} ${to} ${by}`;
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
      <div role="toolbar" aria-label="Add node" className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-3 [scrollbar-width:none]">
        {(Object.keys(EFFECTS) as EffectType[]).map((type) => (
          <Tool key={type} size={20} icon={ICONS[type]} label={`Add ${EFFECTS[type].name}`} onClick={() => add(type)} />
        ))}
        <span className="mx-1 h-6 w-px shrink-0 bg-line" />
        <Tool icon="stepBack" size={18} label="Move node earlier" disabled={index < 1} onClick={() => editEffects(clip, (l) => move(l, selected, index - 1))} />
        <Tool icon="stepForward" size={18} label="Move node later" disabled={index < 0 || index === effects.length - 1} onClick={() => editEffects(clip, (l) => move(l, selected, index + 1))} />
        <Tool icon="trash" size={18} label="Delete node" shortcut="Del" disabled={index < 0} onClick={remove} />
      </div>
      <div className="panel-title pr-1.5 [&_.tool]:h-5.5">
        <h2 className="flex-1">Nodes</h2>
        <Tool icon="zoomOut" size={16} label="Zoom out" onClick={() => zoomAt(1 / 1.25)} />
        <Tool icon="zoomIn" size={16} label="Zoom in" onClick={() => zoomAt(1.25)} />
        <Tool icon="fit" size={16} label="Fit all nodes in view" onClick={() => setCamera(null)} />
      </div>
      <div
        ref={canvas}
        onPointerDown={pan}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-panel active:cursor-grabbing"
        style={{
          backgroundImage: 'linear-gradient(#202125 1px, transparent 1px), linear-gradient(90deg, #202125 1px, transparent 1px)',
          backgroundSize: `${81 * view.k}px ${54 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
      >
        <div className="absolute origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg aria-hidden="true" className="absolute overflow-visible" width="1" height="1">
            {nodes.slice(1).map((node, i) => (
              <path key={node.id} d={wire(nodes[i], node)} fill="none" stroke="#e3b52b" strokeWidth="2" />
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
                style={{ left: node.x, top: -HEIGHT / 2 + (held ? 14 : 0), width: WIDTH, height: HEIGHT }}
              >
                <button
                  aria-pressed={on}
                  aria-label={`${node.name} node${off ? ', off' : ''}`}
                  title={node.id === 'grade' ? 'Double-click to open the Color page' : node.name}
                  onPointerDown={(e) => dragNode(e, node)}
                  onClick={() => onSelect(node.id)}
                  onDoubleClick={() => node.id === 'grade' && openPage('color')}
                  className={`relative grid h-full w-full place-items-center rounded-[4px] border text-[12px] ${
                    on ? 'border-mark bg-[#45464d]' : 'border-[#121314] bg-raised hover:border-dim'
                  } ${off ? 'text-dim opacity-60' : 'text-bright'}`}
                >
                  <span className="max-w-full truncate px-2">{node.name}</span>
                  <span className="absolute inset-x-0.5 bottom-0.5 h-px bg-[#7f9bc4]" />
                </button>
                {node.ports !== 'out' && (
                  <span aria-hidden="true" className="pointer-events-none absolute top-1/2 -left-2.5 -translate-y-1/2 border-y-4 border-l-8 border-y-transparent border-l-[#e3b52b]" />
                )}
                {node.ports !== 'in' && (
                  <span aria-hidden="true" className="pointer-events-none absolute top-1/2 -right-2.5 size-2 -translate-y-1/2 bg-[#eeeeef]" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
