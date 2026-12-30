import { useEffect, useRef, type ReactNode } from 'react';
import { toggleKeyframe } from '../app/actions';
import { player } from '../engine/player';
import { clipDuration, clipTransform, findAsset, findClip, setTransform, updateClips } from '../model/ops';
import { EFFECTS } from '../model/look';
import type { Clip, Effect, Project, TextStyle, Transform, TransitionType } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';

/** Groups a run of changes, such as a slider drag, into one undo step. */
export function useGesture() {
  const before = useRef<Project | null>(null);
  const begin = () => {
    before.current ??= editor().project;
  };
  const end = () => {
    if (before.current) editor().endGesture(before.current);
    before.current = null;
  };
  useEffect(() => end, []);
  const apply = (edit: (p: Project) => Project) => {
    if (before.current) editor().preview(edit(editor().project));
    else editor().commit(edit);
  };
  return { begin, end, apply };
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-3 py-3">
      <h3 className="mb-2 font-semibold text-bright">{title}</h3>
      <div className="grid gap-2">{children}</div>
    </section>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
      <span className="text-dim">{label}</span>
      {children}
    </label>
  );
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** Value set by double-clicking the slider. */
  reset?: number;
  onEdit(value: number): (p: Project) => Project;
}

export function Slider({ label, value, min, max, step = 1, unit = '%', reset, onEdit }: SliderProps) {
  const { begin, end, apply } = useGesture();
  const shown = Number(value.toFixed(step < 1 ? 1 : 0));
  return (
    <Row label={label}>
      <span className="flex items-center gap-2">
        <input
          type="range"
          className="min-w-0 flex-1"
          {...{ min, max, step }}
          value={value}
          onPointerDown={begin}
          onPointerUp={end}
          onPointerCancel={end}
          onDoubleClick={() => reset !== undefined && apply(onEdit(reset))}
          onChange={(e) => apply(onEdit(e.target.valueAsNumber))}
        />
        <span className="w-11 text-right tabular-nums">
          {shown}
          {unit}
        </span>
      </span>
    </Row>
  );
}

const FONTS = [
  ['Segoe UI, system-ui, sans-serif', 'Sans'],
  ['Georgia, serif', 'Serif'],
  ['Impact, "Arial Narrow Bold", sans-serif', 'Impact'],
  ['Consolas, monospace', 'Mono'],
  ['"Comic Sans MS", cursive', 'Comic'],
];

function TextSection({ clip }: { clip: Clip }) {
  const { begin, end, apply } = useGesture();
  const text = clip.text!;
  const edit = (patch: Partial<TextStyle>) => (p: Project) =>
    updateClips(p, [clip.id], (c) => ({ ...c, text: { ...c.text!, ...patch } }));
  return (
    <Section title="Text">
      <textarea
        aria-label="Text content"
        className="field h-auto resize-y py-1.5"
        rows={2}
        value={text.content}
        onFocus={begin}
        onBlur={end}
        onChange={(e) => apply(edit({ content: e.target.value }))}
      />
      <Row label="Font">
        <select className="field" value={text.font} onChange={(e) => apply(edit({ font: e.target.value }))}>
          {FONTS.map(([value, name]) => (
            <option key={name} value={value}>{name}</option>
          ))}
        </select>
      </Row>
      <Slider label="Size" value={text.size * 100} min={2} max={40} step={0.5} reset={10} onEdit={(v) => edit({ size: v / 100 })} />
      <Row label="Weight">
        <select className="field" value={text.weight} onChange={(e) => apply(edit({ weight: +e.target.value }))}>
          <option value={400}>Regular</option>
          <option value={700}>Bold</option>
        </select>
      </Row>
      <Row label="Align">
        <select className="field" value={text.align} onChange={(e) => apply(edit({ align: e.target.value as TextStyle['align'] }))}>
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </select>
      </Row>
      <Row label="Color">
        <input type="color" className="field w-full px-1" value={text.color} onFocus={begin} onBlur={end} onChange={(e) => apply(edit({ color: e.target.value }))} />
      </Row>
      <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
        <span className="text-dim">Backdrop</span>
        <span className="flex items-center gap-2">
          <input
            type="checkbox"
            aria-label="Show backdrop"
            checked={text.background !== null}
            onChange={(e) => apply(edit({ background: e.target.checked ? '#000000' : null }))}
          />
          {text.background !== null && (
            <input type="color" aria-label="Backdrop color" className="field min-w-0 flex-1 px-1" value={text.background} onFocus={begin} onBlur={end} onChange={(e) => apply(edit({ background: e.target.value }))} />
          )}
        </span>
      </div>
    </Section>
  );
}

/** Settings of one effect on a clip. */
export function EffectControls({ clip, effect }: { clip: Clip; effect: Effect }) {
  const { begin, end, apply } = useGesture();
  const edit = (patch: Partial<Effect>) => (p: Project) =>
    updateClips(p, [clip.id], (c) => ({
      ...c,
      effects: c.effects?.map((e) => (e.id === effect.id ? { ...e, ...patch } : e)),
    }));
  return (
    <Section title={EFFECTS[effect.type].name}>
      {effect.color && (
        <Row label="Color">
          <input
            type="color"
            className="field w-full px-1"
            value={effect.color}
            onFocus={begin}
            onBlur={end}
            onChange={(e) => apply(edit({ color: e.target.value }))}
          />
        </Row>
      )}
      {EFFECTS[effect.type].params.map((q) => (
        <Slider
          key={q.key}
          label={q.name}
          value={effect.params[q.key] ?? q.value}
          min={q.min}
          max={q.max}
          unit=""
          reset={q.value}
          onEdit={(v) => edit({ params: { ...effect.params, [q.key]: v } })}
        />
      ))}
      <div className="flex justify-end gap-1">
        <Tool
          icon="bypass"
          label={effect.enabled ? 'Turn effect off' : 'Turn effect on'}
          on={effect.enabled}
          onClick={() => editor().commit(edit({ enabled: !effect.enabled }))}
        />
        <Tool
          icon="trash"
          label="Remove effect"
          onClick={() =>
            editor().commit((p) =>
              updateClips(p, [clip.id], (c) => ({
                ...c,
                effects: c.effects?.filter((e) => e.id !== effect.id),
              })),
            )
          }
        />
      </div>
    </Section>
  );
}

function ClipInspector({ clip, visual }: { clip: Clip; visual: boolean }) {
  const project = useEditor((s) => s.project);
  const asset = findAsset(project, clip.assetId);
  const { commit } = editor();
  const edit = (fn: (c: Clip) => Clip) => (p: Project) => updateClips(p, [clip.id], fn);
  const transform = (patch: Partial<Transform>) =>
    edit((c) => setTransform(c, editor().playhead, patch));
  // Only follow the playhead when keyframes make values depend on it.
  const playhead = useEditor((s) => (visual ? s.playhead : 0));
  const { x, y, scale, opacity } = clipTransform(clip, playhead);
  const now = clip.inPoint + playhead - clip.start;
  const inside = now >= clip.inPoint && now < clip.outPoint;
  const keys = clip.keyframes ?? [];
  const onKey = keys.some((k) => Math.abs(k.time - now) <= 1000);
  const jump = (time?: number) => time !== undefined && player.seek(clip.start + time - clip.inPoint);
  const maxTransition = Math.min(3, clipDuration(clip) / 1e6);

  return (
    <>
      <h2 className="truncate border-b border-line px-3 py-2.5 font-semibold text-bright" title={asset?.name}>
        {asset?.name ?? 'Text'}
      </h2>
      {clip.text && <TextSection clip={clip} />}
      {visual && (
        <Section title="Transform">
          <div className="flex items-center justify-between">
            <span>Keyframes</span>
            <span className="flex">
              <Tool icon="stepBack" label="Previous keyframe" disabled={!keys.length} onClick={() => jump(keys.findLast((k) => k.time < now - 1000)?.time)} />
              <Tool icon={onKey ? 'keyframeOn' : 'keyframe'} label={onKey ? 'Remove keyframe' : 'Add keyframe'} on={onKey} disabled={!inside} onClick={() => toggleKeyframe(clip)} />
              <Tool icon="stepForward" label="Next keyframe" disabled={!keys.length} onClick={() => jump(keys.find((k) => k.time > now + 1000)?.time)} />
            </span>
          </div>
          <Slider label="Scale" value={scale * 100} min={5} max={400} reset={100} onEdit={(v) => transform({ scale: v / 100 })} />
          <Slider label="Across" value={x * 100} min={-100} max={100} reset={0} onEdit={(v) => transform({ x: v / 100 })} />
          <Slider label="Down" value={y * 100} min={-100} max={100} reset={0} onEdit={(v) => transform({ y: v / 100 })} />
          <Slider label="Opacity" value={opacity * 100} min={0} max={100} reset={100} onEdit={(v) => transform({ opacity: v / 100 })} />
        </Section>
      )}
      {clip.effects?.map((e) => <EffectControls key={e.id} clip={clip} effect={e} />)}
      {asset?.hasAudio && (
        <Section title="Audio">
          <Slider label="Volume" value={clip.volume * 100} min={0} max={200} reset={100} onEdit={(v) => edit((c) => ({ ...c, volume: v / 100 }))} />
        </Section>
      )}
      {visual && (
        <Section title="Transition in">
          <Row label="Style">
            <select
              className="field"
              value={clip.transitionIn?.type ?? ''}
              onChange={(e) => {
                const type = e.target.value as TransitionType | '';
                commit(
                  edit((c) => ({
                    ...c,
                    transitionIn: type
                      ? { type, duration: c.transitionIn?.duration ?? Math.min(1e6, clipDuration(c)) }
                      : undefined,
                  })),
                );
              }}
            >
              <option value="">None</option>
              <option value="crossfade">Crossfade</option>
              <option value="dip">Dip to black</option>
              <option value="wipe">Wipe</option>
            </select>
          </Row>
          {clip.transitionIn && (
            <Slider
              label="Length"
              value={Math.min(maxTransition, clip.transitionIn.duration / 1e6)}
              min={0.1}
              max={maxTransition}
              step={0.1}
              unit="s"
              onEdit={(v) =>
                edit((c) => ({ ...c, transitionIn: { ...c.transitionIn!, duration: Math.round(v * 1e6) } }))
              }
            />
          )}
        </Section>
      )}
    </>
  );
}

export function Inspector() {
  const selection = useEditor((s) => s.selection);
  const project = useEditor((s) => s.project);
  const found = selection.length === 1 ? findClip(project, selection[0]) : null;
  return (
    <aside aria-label="Inspector" className="min-h-0 overflow-y-auto bg-panel">
      {found ? (
        <ClipInspector key={found.clip.id} clip={found.clip} visual={found.track.kind !== 'audio'} />
      ) : (
        <p className="p-4 text-center text-dim">
          {selection.length ? `${selection.length} clips selected. Select one to edit it.` : 'Select a clip to edit it'}
        </p>
      )}
    </aside>
  );
}
