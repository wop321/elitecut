import { useEffect, useRef } from 'react';
import { MASK_SIZE } from '../engine/masks';
import { player } from '../engine/player';
import { clipTransform, findClip, updateClips } from '../model/ops';
import type { Clip, Mask, Project } from '../model/types';
import { addMaskPoint, cancelMask, chooseOutline, clearMaskPoints, startMask, trackMask, useMaskSession } from '../state/maskSession';
import { editor, useEditor } from '../state/store';
import { Row, Section, Slider } from './fields';
import { Icon } from './Icon';

const SIZES = ['Small', 'Medium', 'Large'];

function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange(v: T): void }) {
  return (
    <span role="radiogroup" aria-label={label} className="flex h-5.5 gap-px border border-line bg-line">
      {options.map(([id, name]) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`min-w-0 flex-1 truncate px-1 ${value === id ? 'bg-chrome text-bright' : 'bg-raised hover:text-bright'}`}
        >
          {name}
        </button>
      ))}
    </span>
  );
}

/** Finds, follows and applies the mask of a clip. */
export function MaskControls({ clip }: { clip: Clip }) {
  const session = useMaskSession();
  const playhead = useEditor((s) => s.playhead);
  const active = session.clipId === clip.id;
  const { mask } = clip;
  if (!clip.assetId) return null;

  const edit = (patch: Partial<Mask>) => (p: Project) =>
    updateClips(p, [clip.id], (c) => (c.mask ? { ...c, mask: { ...c.mask, ...patch } } : c));
  const here = session.playhead === playhead;
  const picked = here && session.outlines.length > 0;

  return (
    <Section
      title="Smart Mask"
      actions={
        mask && !active ? (
          <button
            className="mini"
            title="Remove mask"
            aria-label="Remove mask"
            onClick={() => editor().commit((p) => updateClips(p, [clip.id], (c) => ({ ...c, mask: undefined })))}
          >
            <Icon name="trash" size={14} />
          </button>
        ) : undefined
      }
    >
      {active && session.step !== 'pick' && (
        <div className="px-2.5 pb-1.5">
          <progress className="mb-1.5 block h-1.5 w-full accent-mark" value={session.progress} max={1} aria-label="Progress" />
          <p className="flex items-center justify-between text-dim tabular-nums">
            {session.step === 'tracking' ? 'Following the subject' : session.progress > 0 && session.progress < 1 ? 'Downloading the model (only needed once)' : 'Starting'}
            <span>{Math.floor(session.progress * 100)}%</span>
          </p>
          <button className="btn mt-2 w-full rounded-[3px]" onClick={cancelMask}>Cancel</button>
        </div>
      )}
      {active && session.step === 'pick' && (
        <>
          <p className="px-2.5 pb-1.5 text-dim">
            {picked ? 'Click to add a part. Alt-click to leave a part out.' : session.busy ? 'Looking…' : 'Click a person or object in the viewer.'}
          </p>
          {picked && (
            <Row label="Size">
              <Choice label="Size" options={SIZES.map((name, i) => [i, name])} value={session.choice} onChange={chooseOutline} />
            </Row>
          )}
          <div className="grid grid-cols-3 gap-1.5 px-2.5 py-1.5 [&>.btn]:rounded-[3px] [&>.btn]:px-1">
            <button className="btn btn-primary" disabled={!picked || session.busy} onClick={trackMask}>Track</button>
            <button className="btn" disabled={!session.points.length} onClick={clearMaskPoints}>Clear</button>
            <button className="btn" onClick={cancelMask}>Cancel</button>
          </div>
        </>
      )}
      {!active && mask && (
        <>
          <Row label="Use for">
            <Choice label="Use for" options={[['cutout', 'Cut out'], ['limit', 'Effects']]} value={mask.use} onChange={(use) => editor().commit(edit({ use }))} />
          </Row>
          <Row label="Area">
            <Choice
              label="Area"
              options={[['in', 'Subject'], ['out', 'The rest']]}
              value={mask.invert ? 'out' : 'in'}
              onChange={(v) => editor().commit(edit({ invert: v === 'out' }))}
            />
          </Row>
          {mask.use === 'limit' && <p className="px-2.5 py-1 text-dim">Effects and color change only this area.</p>}
          <Slider label="Softness" value={mask.soft} min={0} max={100} reset={0} onEdit={(soft) => edit({ soft })} />
          <Slider label="Grow" value={mask.grow} min={-100} max={100} reset={0} onEdit={(grow) => edit({ grow })} />
        </>
      )}
      {!active && (
        <div className="px-2.5 py-1.5">
          <button className="btn w-full rounded-[3px]" onClick={() => startMask(clip)}>{mask ? 'Pick again' : 'Pick a subject'}</button>
        </div>
      )}
    </Section>
  );
}

/** Covers the viewer while a subject is being picked, and tints what was found. */
export function MaskOverlay() {
  const { clipId, step, outlines, choice, points, playhead: at, busy } = useMaskSession();
  const playhead = useEditor((s) => s.playhead);
  const host = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cells = at === playhead ? outlines[choice] : undefined;
  const on = clipId !== null && step === 'pick';

  useEffect(() => {
    if (!on) return;
    const place = () => {
      const { project, playhead } = editor();
      const found = findClip(project, clipId!);
      const size = player.boundsOf(clipId!);
      area.current!.hidden = !found || !size;
      if (!found || !size) return;
      const { x, y } = clipTransform(found.clip, playhead);
      Object.assign(area.current!.style, {
        left: `${(0.5 + x - size.width / 2) * 100}%`,
        top: `${(0.5 + y - size.height / 2) * 100}%`,
        width: `${size.width * 100}%`,
        height: `${size.height * 100}%`,
        rotate: `${-size.rotation}deg`,
        scale: `${found.clip.flipX ? -1 : 1} ${found.clip.flipY ? -1 : 1}`,
      });
    };
    place();
    return player.onDraw(place);
  }, [on, clipId]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(MASK_SIZE, MASK_SIZE);
    if (cells) {
      for (let i = 0; i < cells.length; i++) {
        const sure = Math.max(0, Math.min(1, (cells[i] - 124) / 8));
        image.data.set([255, 150, 20, sure * 140], i * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [cells, on]);

  if (!on) return null;
  return (
    <div
      ref={host}
      className={`absolute inset-0 ${busy ? 'cursor-progress' : 'cursor-crosshair'}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        const box = area.current!;
        const r = box.getBoundingClientRect();
        // Back to the clip as recorded: not turned, not flipped.
        const [dx, dy] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
        const back = (-parseFloat(box.style.rotate || '0') * Math.PI) / 180;
        const [sx, sy = sx] = (box.style.scale || '1').split(' ').map(Number);
        const x = 0.5 + ((dx * Math.cos(back) - dy * Math.sin(back)) / box.offsetWidth) * sx;
        const y = 0.5 + ((dx * Math.sin(back) + dy * Math.cos(back)) / box.offsetHeight) * sy;
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) addMaskPoint({ x, y, add: !e.altKey });
      }}
    >
      <div ref={area} className="pointer-events-none absolute outline-1 outline-mark/60">
        <canvas ref={canvas} width={MASK_SIZE} height={MASK_SIZE} className="absolute inset-0 h-full w-full" />
        {at === playhead &&
          points.map((p, i) => (
            <span
              key={i}
              className={`absolute size-2.5 -translate-1/2 rounded-full border-2 ${p.add ? 'border-black bg-mark' : 'border-black bg-white'}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            />
          ))}
      </div>
    </div>
  );
}
