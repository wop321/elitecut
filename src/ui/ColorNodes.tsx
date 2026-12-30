import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EFFECTS } from '../model/look';
import { findAsset, updateClips } from '../model/ops';
import type { Clip } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Shot, type Picture } from './ColorThumbs';

const WIDTH = 64;
const HEIGHT = 57;
const PITCH = 108;
const ROW = 84;
/** Room for the clip's input and output at the sides. */
const SIDE = 44;

interface Step {
  key: string;
  name: string;
  /** Position among the processing steps. */
  number: number;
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
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width } = box;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);

  const steps: Step[] = [];
  if (clip) {
    const effects = clip.effects ?? [];
    const graded = <Shot picture={picture} effects={clip.effects} grade={clip.grade} />;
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
  }

  const columns = Math.max(1, Math.floor((width - SIDE * 2) / PITCH));
  const at = steps.map((_, i) => ({ x: SIDE + 40 + (i % columns) * PITCH, y: 24 + Math.floor(i / columns) * ROW }));
  const port = 17;
  const rows = Math.ceil(steps.length / columns);
  const height = Math.max(rows * ROW + 24, box.height);
  const input = { x: 11, y: 62 };
  const output = { x: width - 23, y: 62 + (rows - 1) * ROW };
  const wires = at.slice(1).map((b, i) => {
    const a = at[i];
    const [x1, y1, x2, y2] = [a.x + WIDTH, a.y + port, b.x, b.y + port];
    if (a.y === b.y) return `M${x1} ${y1}H${x2}`;
    // The row is full, so run the wire back between the rows.
    const middle = a.y + HEIGHT + (ROW - HEIGHT) / 2;
    return `M${x1} ${y1}h9V${middle}H${x2 - 9}V${y2}H${x2}`;
  });
  if (at.length) {
    const end = at.at(-1)!;
    wires.push(`M${input.x + 12} ${input.y}L${at[0].x} ${at[0].y + port}`, `M${end.x + WIDTH} ${end.y + port}L${output.x} ${output.y}`);
  }

  return (
    <section aria-label="Nodes" className="flex min-h-0 min-w-0 flex-col bg-base">
      <div className="panel-title">
        <h2 className="flex-1 truncate text-center" title={name}>Clip</h2>
      </div>
      <div ref={host} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-panel">
        {width > 0 && clip && (
          <div className="relative" style={{ height }}>
            <svg aria-hidden="true" className="absolute inset-0" width={width} height={height}>
              <path d={wires.join('')} fill="none" stroke="#85868b" strokeWidth="1.500" />
            </svg>
            <End name="Input" {...input} />
            <End name="Output" {...output} />
            <ol>
              {steps.map((s, i) => (
                <li
                  key={s.key}
                  aria-current={s.current}
                  className={`absolute rounded-[3px] border bg-raised p-[3px] ${s.current ? 'border-mark' : 'border-[#121314]'} ${s.open ? 'hover:border-dim' : ''}`}
                  style={{ left: at[i].x, top: at[i].y, width: WIDTH, height: HEIGHT }}
                >
                  <div className={s.off ? 'opacity-40' : ''}>{s.shot}</div>
                  <div className="flex h-5 items-center border-t border-[#7f9bc4] pl-0.5 text-[11px] text-bright tabular-nums">
                    {String(s.number).padStart(2, '0')}
                  </div>
                  <span className={`absolute top-full right-0 left-0 truncate pt-1 text-center text-[11px] ${s.off ? 'text-dim' : ''}`}>{s.name}</span>
                  {s.open && (
                    <button className="absolute inset-0" title={`Open ${s.name} on the Fusion page`} aria-label={`Open ${s.name} on the Fusion page`} onClick={s.open} />
                  )}
                  {s.toggle && (
                    <button
                      role="switch"
                      aria-checked={!s.off}
                      aria-label={`${s.name} on`}
                      title={s.off ? `Turn ${s.name} on` : `Turn ${s.name} off`}
                      className="switch absolute!"
                      style={{ right: 3, bottom: 4 }}
                      onClick={s.toggle}
                    />
                  )}
                  <span aria-hidden="true" className="absolute border-y-4 border-l-7 border-y-transparent border-l-[#8fc31f]" style={{ left: -9, top: port - 4 }} />
                  <span aria-hidden="true" className="absolute size-1.75 bg-[#8fc31f]" style={{ right: -9, top: port - 4 }} />
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}

/** Where the picture enters or leaves the chain. */
const End = ({ name, x, y }: { name: string; x: number; y: number }) => (
  <span title={name} className="absolute grid h-6 w-3 place-items-center rounded-[3px] border border-[#121314] bg-raised" style={{ left: x, top: y - 12 }}>
    <span className="size-1.75 rounded-full bg-[#8fc31f]" />
  </span>
);
