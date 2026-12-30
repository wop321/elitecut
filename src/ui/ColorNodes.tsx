import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EFFECTS } from '../model/look';
import { MaskControls } from './SmartMask';
import { findAsset, updateClips } from '../model/ops';
import type { Clip } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Shot, type Picture } from './ColorThumbs';

const LABEL = 20;
const GAP = 24;
const WIRE = '#7d7d86';

interface Step {
  key: string;
  name: string;
  /** Position among the processing steps. */
  number?: number;
  shot: ReactNode;
  current?: boolean;
  off?: boolean;
  open?(): void;
  toggle?(): void;
}

/** The clip's processing steps, in the order the engine runs them. */
export function ColorNodes({ clip, picture }: { clip: Clip | null; picture: Picture | null }) {
  const name = useEditor((s) => findAsset(s.project, clip?.assetId)?.name);
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);

  const steps: Step[] = [];
  if (clip) {
    const effects = clip.effects ?? [];
    const graded = <Shot picture={picture} effects={clip.effects} grade={clip.grade} />;
    steps.push({ key: 'source', name: 'Source', shot: <Shot picture={picture} /> });
    effects.forEach((e, i) =>
      steps.push({
        key: e.id,
        name: EFFECTS[e.type].name,
        number: i + 1,
        off: !e.enabled,
        shot: <Shot picture={picture} effects={clip.effects} upTo={i + 1} />,
        open: () => editor().set({ page: 'fusion' }),
        toggle: () =>
          editor().commit((p) =>
            updateClips(p, [clip.id], (c) => ({
              ...c,
              effects: c.effects?.map((x) => (x.id === e.id ? { ...x, enabled: !x.enabled } : x)),
            })),
          ),
      }),
    );
    steps.push({ key: 'grade', name: 'Grade', number: effects.length + 1, current: true, shot: graded });
    steps.push({ key: 'output', name: 'Output', shot: graded });
  }

  const columns = Math.max(2, Math.floor(width / 108));
  const pitch = width / columns;
  const w = Math.max(40, Math.min(110, Math.round(pitch - 28)));
  const picH = Math.round((w * 9) / 16);
  const h = picH + LABEL;
  const at = steps.map((_, i) => ({
    x: Math.round((i % columns) * pitch + (pitch - w) / 2),
    y: 16 + Math.floor(i / columns) * (h + GAP),
  }));
  const port = picH / 2;
  const wires = at.slice(1).map((b, i) => {
    const a = at[i];
    const [x1, y1, x2, y2] = [a.x + w, a.y + port, b.x, b.y + port];
    if (a.y === b.y) return `M${x1} ${y1}H${x2}`;
    // The row is full, so run the wire back between the rows.
    const middle = a.y + h + GAP / 2;
    return `M${x1} ${y1}h7V${middle}H${x2 - 7}V${y2}H${x2}`;
  });
  const height = (at.at(-1)?.y ?? 0) + h + 16;

  return (
    <section aria-label="Nodes" className="flex min-h-0 min-w-0 flex-col bg-base">
      <div className="panel-title">
        <h2>Nodes</h2>
        <span className="ml-auto truncate text-[11px] text-dim">{clip && (clip.text ? 'Title' : name)}</span>
      </div>
      <div
        ref={host}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-[#171719] bg-[radial-gradient(#2b2b31_1px,transparent_1px)] [background-size:12px_12px]"
      >
        {width > 0 && clip && (
          <div className="relative" style={{ height }}>
            <svg aria-hidden="true" className="absolute inset-0" width={width} height={height}>
              <path d={wires.join('')} fill="none" stroke={WIRE} strokeWidth="1.500" />
            </svg>
            <ol>
              {steps.map((s, i) => (
                <li
                  key={s.key}
                  aria-current={s.current}
                  className={`absolute border bg-raised ${s.current ? 'border-mark' : 'border-black'} ${s.open ? 'hover:border-dim' : ''}`}
                  style={{ left: at[i].x, top: at[i].y, width: w, height: h }}
                >
                  <div className={s.off ? 'opacity-40' : ''}>{s.shot}</div>
                  <div className="flex items-center gap-1 px-1 text-[11px]" style={{ height: LABEL - 4 }}>
                    {s.number && <span className="tabular-nums">{String(s.number).padStart(2, '0')}</span>}
                    <span className={`truncate ${s.off ? '' : 'text-bright'}`}>{s.name}</span>
                  </div>
                  {s.open && (
                    <button className="absolute inset-0" title={`Open ${s.name} on the Fusion page`} aria-label={`Open ${s.name} on the Fusion page`} onClick={s.open} />
                  )}
                  {s.toggle && (
                    <button
                      role="switch"
                      aria-checked={!s.off}
                      aria-label={`${s.name} on`}
                      title={s.off ? `Turn ${s.name} on` : `Turn ${s.name} off`}
                      className="switch absolute right-1"
                      style={{ position: 'absolute', bottom: 4 }}
                      onClick={s.toggle}
                    />
                  )}
                  {i > 0 && <Port side={{ left: -4 }} top={port} />}
                  {i < steps.length - 1 && <Port side={{ right: -4 }} top={port} />}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      {clip && (
        <div className="max-h-3/5 shrink-0 overflow-y-auto border-t border-line bg-panel">
          <MaskControls key={clip.id} clip={clip} />
        </div>
      )}
    </section>
  );
}

const Port = ({ side, top }: { side: { left?: number; right?: number }; top: number }) => (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute h-1.75 w-1.75 rounded-full border border-black"
    style={{ ...side, top: top - 4, background: '#a9a9b2' }}
  />
);
