import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { closestWeight, fontCss } from '../engine/fonts';
import { player } from '../engine/player';
import { clipEnd, updateClips } from '../model/ops';
import {
  ANIMATE, ANIMATE_GROUPS, COUNTER, FINISH, FONTS, LIVE, LOOKS, ORDERS, SCOPES,
  defaultMotion, moveSpans, outTimingOf, styleSpan, usual, type Definition,
} from '../model/text';
import { TEXT_PRESETS, restyle } from '../model/textPresets';
import type { AnimateType, Clip, FinishType, Knobs, LiveType, MotionTiming, Project, TextMotion, TextScope, TextSpan, TextStyle } from '../model/types';
import { addFonts, ownFonts, removeFont } from '../state/fonts';
import { ownPresets, savePreset } from '../state/textPresets';
import { editor, useEditor } from '../state/store';
import { Icon } from './Icon';
import { NumberBox, Row, Section, Slider, useGesture } from './fields';

type EditText = (fn: (t: TextStyle) => TextStyle) => (p: Project) => Project;
type EditMotion = (fn: (m: TextMotion) => TextMotion) => (p: Project) => Project;

const useText = (clip: Clip) => {
  const edit: EditText = (fn) => (p) => updateClips(p, [clip.id], (c) => ({ ...c, text: fn(c.text!) }));
  const editMotion: EditMotion = (fn) => edit((t) => ({ ...t, motion: fn(t.motion ?? { ...defaultMotion(), out: false }) }));
  return { text: clip.text!, motion: clip.text!.motion ?? { ...defaultMotion(), out: false }, edit, editMotion };
};

// --- Small controls ---

function Check({ label, on, onChange, children }: { label: string; on: boolean; onChange(on: boolean): void; children?: ReactNode }) {
  return (
    <Row label="">
      <span className="flex items-center gap-2">
        <button role="checkbox" aria-checked={on} className={`group flex items-center gap-2 text-left hover:text-bright ${on ? 'text-bright' : ''}`} onClick={() => onChange(!on)}>
          <span className="grid size-3.5 shrink-0 place-items-center rounded-[2px] border border-black bg-[#1a1b1e]">
            {on && (
              <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                <path d="m2 6 3 3 5-6" fill="none" stroke="var(--color-bright)" strokeWidth="1.700" />
              </svg>
            )}
          </span>
          {label}
        </button>
        {children}
      </span>
    </Row>
  );
}

/** A row of choices, one of them on. */
export function Choices<T extends string>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T | null; onChange(v: T): void }) {
  return (
    <span role="group" aria-label={label} className="flex h-5.5 min-w-0 overflow-hidden rounded-[2px] border border-[#111214] bg-[#1c1d1f]">
      {options.map(([id, name]) => (
        <button key={id} aria-pressed={value === id} className={`min-w-0 flex-1 truncate px-1 ${value === id ? 'bg-raised text-bright' : 'text-dim hover:text-bright'}`} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </span>
  );
}

function Color({ label, value, onEdit }: { label: string; value: string; onEdit(v: string): (p: Project) => Project }) {
  const { begin, end, apply } = useGesture();
  return (
    <Row label={label}>
      <input type="color" aria-label={label} className="field w-full px-1" value={value} onFocus={begin} onBlur={end} onChange={(e) => apply(onEdit(e.target.value))} />
    </Row>
  );
}

/** The settings of one effect, whatever they are. */
function KnobRows({ of, values, onEdit }: { of: Definition; values: Knobs; onEdit(patch: Knobs): (p: Project) => Project }) {
  return (
    <>
      {of.knobs.map((k) => {
        const value = values[k.key] ?? k.value;
        if ('options' in k) {
          return (
            <Row key={k.key} label={k.name}>
              {k.options.length <= 3 && k.options.every(([, n]) => n.length < 11) ? (
                <Choices label={k.name} options={k.options} value={value as string} onChange={(v) => editor().commit(onEdit({ [k.key]: v }))} />
              ) : (
                <select className="field" aria-label={k.name} value={value as string} onChange={(e) => editor().commit(onEdit({ [k.key]: e.target.value }))}>
                  {k.options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
            </Row>
          );
        }
        if ('color' in k) return <Color key={k.key} label={k.name} value={value as string} onEdit={(v) => onEdit({ [k.key]: v })} />;
        if (typeof k.value === 'boolean') {
          return <Check key={k.key} label={k.name} on={value as boolean} onChange={(on) => editor().commit(onEdit({ [k.key]: on }))} />;
        }
        const { min, max, step } = k as { min: number; max: number; step: number };
        if (max > 1e6) {
          return (
            <Row key={k.key} label={k.name}>
              <NumberBox label={k.name} className="w-full" value={value as number} {...{ min, max, step }} onEdit={(v) => onEdit({ [k.key]: v })} />
            </Row>
          );
        }
        return <Slider key={k.key} label={k.name} value={value as number} {...{ min, max, step }} reset={k.value as number} onEdit={(v) => onEdit({ [k.key]: v })} />;
      })}
    </>
  );
}

// --- Text ---

type LocalFonts = { queryLocalFonts?(): Promise<{ family: string }[]> };
let installed: string[] = [];

function FontSelect({ value, onChange }: { value: string; onChange(font: string): void }) {
  const [more, setMore] = useState(installed);
  const own = [...new Set(ownFonts((s) => s.fonts).map((f) => f.family))];
  const mine = own.find((f) => fontCss(f) === value);
  const picker = useRef<HTMLInputElement>(null);
  const known = mine || FONTS.some(([css]) => css === value) || more.some((f) => `"${f}"` === value);
  const load = async () => {
    try {
      const fonts = await (window as LocalFonts).queryLocalFonts!();
      installed = [...new Set(fonts.map((f) => f.family))].sort();
      setMore(installed);
    } catch {
      /* The question was declined. */
    }
    if (!installed.length) editor().set({ notice: 'The fonts on this computer could not be listed.' });
  };
  return (
    <span className="flex items-center gap-1">
      <select
      className="field min-w-0 flex-1"
      aria-label="Font"
      value={value}
      style={{ fontFamily: value }}
      onChange={(e) => (e.target.value === '…' ? void load() : onChange(e.target.value))}
    >
      {!known && <option value={value}>{value.split(',')[0].replaceAll('"', '')}</option>}
      {own.length > 0 && (
        <optgroup label="My fonts">
          {own.map((f) => <option key={f} value={fontCss(f)} style={{ fontFamily: fontCss(f) }}>{f}</option>)}
        </optgroup>
      )}
      {FONTS.map(([css, name]) => <option key={css} value={css} style={{ fontFamily: css }}>{name}</option>)}
      {more.length > 0 && (
        <optgroup label="On this computer">
          {more.filter((f) => !own.includes(f)).map((f) => <option key={f} value={`"${f}"`} style={{ fontFamily: f }}>{f}</option>)}
        </optgroup>
      )}
      {!more.length && 'queryLocalFonts' in window && <option value="…">Fonts on this computer…</option>}
    </select>
    {mine && (
      <button className="mini shrink-0" title={`Remove ${mine} from my fonts`} aria-label={`Remove ${mine} from my fonts`} onClick={() => void removeFont(mine)}>
        <Icon name="trash" size={14} />
      </button>
    )}
    <button className="mini shrink-0" title="Add your own fonts (TTF, OTF, WOFF)" aria-label="Add your own fonts" onClick={() => picker.current!.click()}>
      <Icon name="plus" size={14} />
    </button>
    <input
      ref={picker}
      type="file"
      aria-label="Font files"
      hidden
      multiple
      accept=".ttf,.otf,.woff,.woff2"
      onChange={async (e) => {
        const files = [...e.target.files!];
        e.target.value = '';
        const [first] = await addFonts(files);
        if (first) onChange(fontCss(first));
      }}
    />
    </span>
  );
}

function TextTab({ clip }: { clip: Clip }) {
  const { text, edit } = useText(clip);
  const { begin, end, apply } = useGesture();
  /** The characters that are being styled, or null for all. */
  const [part, setPart] = useState<{ from: number; to: number } | null>(null);
  const { from, to } = part ?? { from: 0, to: 0 };
  const own: Partial<TextSpan> = (part && text.spans?.findLast((s) => s.from <= from && from < s.to)) || {};
  const change = (all: Partial<TextStyle>, some: Partial<TextSpan>) =>
    edit((t) => (part ? { ...t, spans: styleSpan(t.spans, from, to, some) } : { ...t, ...all }));
  const both = <K extends 'weight' | 'color' | 'italic'>(key: K, value: TextStyle[K]) =>
    change({ [key]: value }, { [key]: value === text[key] ? undefined : value });

  const setFont = (font: string) => {
    const { fonts } = ownFonts.getState();
    const now = own.weight ?? text.weight;
    const weight = closestWeight(fonts, fonts.find((f) => fontCss(f.family) === font)?.family ?? '', now);
    editor().commit(change({ font, weight }, { font: font === text.font ? undefined : font, weight: weight === text.weight ? undefined : weight }));
  };

  return (
    <>
      <Section title="Text">
        <textarea
          aria-label="Text content"
          className="field mx-2.5 mb-1 h-auto resize-y py-1"
          rows={3}
          value={text.content}
          onFocus={begin}
          onBlur={end}
          onSelect={(e) => {
            const { selectionStart: a, selectionEnd: b, value } = e.currentTarget;
            setPart(a < b && b - a < value.length ? { from: a, to: b } : null);
          }}
          onChange={(e) => {
            const content = e.target.value;
            setPart(null);
            apply(edit((t) => ({ ...t, content, spans: moveSpans(t.content, content, t.spans) })));
          }}
        />
        <div className="mx-2.5 mb-1 flex min-h-5 items-center gap-2 text-[11px] text-dim">
          {part ? (
            <>
              <span className="min-w-0 truncate">Styling <span className="text-bright">“{text.content.slice(from, to)}”</span> only</span>
              <button className="ml-auto shrink-0 hover:text-bright" onClick={() => setPart(null)}>Style all</button>
            </>
          ) : (
            <>
              <span className="truncate">Select some words to style only those</span>
              {text.spans && (
                <button className="ml-auto shrink-0 hover:text-bright" onClick={() => editor().commit(edit((t) => ({ ...t, spans: undefined })))}>Clear word styles</button>
              )}
            </>
          )}
        </div>
        <Row label="Font">
          <FontSelect value={own.font ?? text.font} onChange={setFont} />
        </Row>
        {part ? (
          <Slider label="Size (times)" value={own.size ?? 1} min={0.3} max={3} step={0.05} reset={1} onEdit={(v) => change({}, { size: Math.abs(v - 1) < 0.001 ? undefined : v })} />
        ) : (
          <Slider label="Size" value={text.size * 100} min={2} max={40} step={0.1} digits={1} reset={10} onEdit={(v) => change({ size: v / 100 }, {})} />
        )}
        <Row label="Weight">
          <span className="flex gap-1.5">
            <select className="field min-w-0 flex-1" aria-label="Weight" value={own.weight ?? text.weight} onChange={(e) => editor().commit(both('weight', +e.target.value))}>
              <option value={300}>Light</option>
              <option value={400}>Regular</option>
              <option value={600}>Semibold</option>
              <option value={700}>Bold</option>
              <option value={900}>Black</option>
            </select>
            <button
              aria-pressed={!!(own.italic ?? text.italic)}
              aria-label="Italic"
              title="Italic"
              className={`field w-7 font-serif italic ${(own.italic ?? text.italic) ? '!bg-raised !text-bright' : ''}`}
              onClick={() => editor().commit(both('italic', !(own.italic ?? text.italic)))}
            >
              I
            </button>
          </span>
        </Row>
        <Color label="Color" value={own.color ?? text.color} onEdit={(v) => both('color', v)} />
        {!part && (
          <>
            <Row label="Align">
              <Choices label="Align" options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} value={text.align} onChange={(align) => editor().commit(change({ align }, {}))} />
            </Row>
            <Slider label="Letter spacing" value={text.spacing ?? 0} min={-0.2} max={1} step={0.01} reset={0} onEdit={(spacing) => change({ spacing }, {})} />
            <Slider label="Line height" value={text.lineHeight ?? 1.2} min={0.6} max={3} step={0.05} reset={1.2} onEdit={(lineHeight) => change({ lineHeight }, {})} />
            <Check label="Backdrop" on={text.background !== null} onChange={(on) => editor().commit(change({ background: on ? '#000000' : null }, {}))} />
            {text.background !== null && <Color label="Backdrop color" value={text.background} onEdit={(background) => change({ background }, {})} />}
          </>
        )}
      </Section>
    </>
  );
}

// --- Animate ---

/** The easing of the movement as a curve with two handles. */
function CurveBox({ curve, onEdit }: { curve: [number, number, number, number]; onEdit(c: [number, number, number, number]): (p: Project) => Project }) {
  const { begin, end, apply } = useGesture();
  const [x1, y1, x2, y2] = curve;
  const at = (x: number, y: number) => `${10 + x * 100} ${85 - y * 60}`;
  const move = (e: PointerEvent<SVGCircleElement>, index: 0 | 2) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (((e.clientX - r.left) / r.width) * 120 - 10) / 100));
    const y = Math.max(-0.35, Math.min(1.35, (85 - ((e.clientY - r.top) / r.height) * 110) / 60));
    const next = [...curve] as typeof curve;
    [next[index], next[index + 1]] = [x, y];
    apply(onEdit(next));
  };
  const handle = (index: 0 | 2, x: number, y: number) => (
    <circle
      cx={10 + x * 100}
      cy={85 - y * 60}
      r="4"
      fill="var(--color-bright)"
      className="cursor-grab touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }}
      onPointerMove={(e) => move(e, index)}
      onLostPointerCapture={end}
    />
  );
  return (
    <Row label="Curve">
      <svg viewBox="0 0 120 110" role="img" aria-label="Easing curve. Drag its two handles." className="w-full rounded-[2px] border border-[#111214] bg-[#1c1d1f]">
        <path d="M10 25h100M10 85h100" stroke="#35363c" />
        <path d={`M${at(0, 0)}L${at(x1, y1)}M${at(1, 1)}L${at(x2, y2)}`} stroke="#85868c" />
        <path d={`M${at(0, 0)}C${at(x1, y1)} ${at(x2, y2)} ${at(1, 1)}`} fill="none" stroke="var(--color-mark)" strokeWidth="1.500" />
        {handle(0, x1, y1)}
        {handle(2, x2, y2)}
      </svg>
    </Row>
  );
}

const EASINGS: [MotionTiming['easing'], string][] = [['out', 'Ease'], ['elastic', 'Elastic'], ['linear', 'Even'], ['custom', 'Custom']];

function InOut({ clip }: { clip: Clip }) {
  const { motion, editMotion } = useText(clip);
  const { timing, outTiming } = motion;
  const both = motion.in && motion.out;
  const set = (patch: Partial<TextMotion>) => editor().commit(editMotion((m) => ({ ...m, ...patch })));
  const setTiming = (patch: Partial<MotionTiming>, out: boolean) =>
    editMotion((m) => (out ? { ...m, outTiming: { ...m.outTiming, ...patch } } : { ...m, timing: { ...m.timing, ...patch } }));
  const linked = (...keys: (keyof MotionTiming)[]) => keys.every((k) => outTiming?.[k] === undefined);
  const link = (label: string, ...keys: (keyof MotionTiming)[]) =>
    both && (
      <Check
        label={`Link ${label}`}
        on={linked(...keys)}
        onChange={(on) =>
          editor().commit(
            editMotion((m) => {
              const next = { ...m.outTiming, ...Object.fromEntries(keys.map((k) => [k, on ? undefined : m.timing[k]])) };
              return { ...m, outTiming: next };
            }),
          )
        }
      />
    );
  const out = outTimingOf({ ...motion, outTiming: Object.fromEntries(Object.entries(outTiming ?? {}).filter(([, v]) => v !== undefined)) });
  const times = (o: boolean) => {
    const values = o ? out : timing;
    const name = (s: string) => (o ? `Out ${s}` : s[0].toUpperCase() + s.slice(1));
    return (
      <>
        <Slider label={name('duration')} value={values.duration} min={0.05} max={4} step={0.01} reset={0.6} onEdit={(duration) => setTiming({ duration }, o)} />
        <Slider label={name('delay')} value={values.delay} min={0} max={5} step={0.01} reset={0} onEdit={(delay) => setTiming({ delay }, o)} />
      </>
    );
  };
  const start = () => editor().commit(setTiming({ delay: Math.max(0, editor().playhead - clip.start) / 1e6 }, false));
  const finish = () => editor().commit(setTiming({ delay: Math.max(0, clipEnd(clip) - editor().playhead) / 1e6 }, true));
  return (
    <Section title="In / Out">
      <div className="grid grid-cols-3 gap-1.5 px-2.5 pb-1">
        <button className="btn !px-1" title="The text starts to come in at the playhead" onClick={start}>Set Start</button>
        <button className="btn !px-1" title="The text is gone at the playhead" onClick={finish}>Set End</button>
        <button className="btn !px-1" title="Play this title from its start" onClick={() => playClip(clip)}>Play</button>
      </div>
      <Row label="">
        <span className="flex gap-5 [&>*]:contents">
          {(['in', 'out'] as const).map((k) => (
            <label key={k} className="!flex items-center gap-2">
              <button role="switch" aria-checked={motion[k]} aria-label={k === 'in' ? 'Animate in' : 'Animate out'} className="switch" onClick={() => set({ [k]: !motion[k] })} />
              {k === 'in' ? 'In' : 'Out'}
            </label>
          ))}
        </span>
      </Row>
      {times(false)}
      {link('timing', 'duration', 'delay')}
      {both && !linked('duration', 'delay') && times(true)}
      <Slider label="Delay between" value={timing.between} min={0} max={1} step={0.005} digits={3} reset={0.04} onEdit={(between) => setTiming({ between }, false)} />
      {link('delay between', 'between')}
      {both && !linked('between') && <Slider label="Out between" value={out.between} min={0} max={1} step={0.005} digits={3} reset={0.04} onEdit={(between) => setTiming({ between }, true)} />}
      <Row label="Scope">
        <Choices label="Scope" options={SCOPES} value={timing.scope} onChange={(scope) => editor().commit(setTiming({ scope }, false))} />
      </Row>
      {link('scope', 'scope')}
      {both && !linked('scope') && (
        <Row label="Out scope">
          <Choices label="Out scope" options={SCOPES} value={out.scope} onChange={(scope) => editor().commit(setTiming({ scope }, true))} />
        </Row>
      )}
      <Row label="Easing">
        <Choices label="Easing" options={EASINGS} value={timing.easing} onChange={(easing) => editor().commit(setTiming({ easing }, false))} />
      </Row>
      {link('easing', 'easing')}
      {both && !linked('easing') && (
        <Row label="Out easing">
          <Choices label="Out easing" options={EASINGS} value={out.easing} onChange={(easing) => editor().commit(setTiming({ easing }, true))} />
        </Row>
      )}
      {(timing.easing === 'custom' || out.easing === 'custom') && (
        <CurveBox curve={motion.curve ?? [0.3, 0, 0.1, 1]} onEdit={(curve) => editMotion((m) => ({ ...m, curve }))} />
      )}
      <Row label="Order">
        <select className="field" aria-label="Order" value={motion.order} onChange={(e) => set({ order: e.target.value as TextMotion['order'] })}>
          {ORDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Row>
      {motion.out && <Check label="Invert out order" on={motion.invertOut} onChange={(invertOut) => set({ invertOut })} />}
      <Check label="Fit animation to clip" on={motion.fit} onChange={(fit) => set({ fit })} />
    </Section>
  );
}

function playClip(clip: Clip) {
  player.pause();
  player.seek(clip.start);
  player.toggle();
}

/** One way that letters come in and go out, with its settings when it is on. */
function EffectRow({ type, clip }: { type: AnimateType; clip: Clip }) {
  const { motion, editMotion } = useText(clip);
  const definition = ANIMATE[type];
  const stored = motion.effects[type];
  const own = motion.outEffects?.[type];
  const patch = (out: boolean, change: Knobs) =>
    editMotion((m) => {
      const key = out ? 'outEffects' : 'effects';
      return { ...m, [key]: { ...m[key], [type]: { ...m[key]?.[type], ...change } } };
    });
  const { name } = definition;
  const on = !!stored?.on;
  const both = motion.in && motion.out && type !== 'typewriter' && type !== 'caret' && type !== 'highlight';
  return (
    <div className={`grid gap-1 ${on || own?.on ? 'border-y border-line/60 bg-black/8 py-1' : ''}`}>
      <Check label={name} on={on} onChange={(v) => editor().commit(patch(false, { on: v }))} />
      {on && <KnobRows of={definition} values={stored} onEdit={(change) => patch(false, change)} />}
      {on && both && (
        <Check
          label={`Link ${name.toLowerCase()} in and out`}
          on={!own}
          onChange={(link) =>
            editor().commit(
              editMotion((m) => {
                const { [type]: _, ...rest } = m.outEffects ?? {};
                return { ...m, outEffects: link ? rest : { ...rest, [type]: { ...usual(definition), ...m.effects[type]! } } };
              }),
            )
          }
        />
      )}
      {on && both && own && (
        <>
          <Check label={`${name} on the way out`} on={!!own.on} onChange={(v) => editor().commit(patch(true, { on: v }))} />
          {own.on && <KnobRows of={definition} values={own} onEdit={(change) => patch(true, change)} />}
        </>
      )}
    </div>
  );
}

const small = 'pt-2 pb-0.5 text-[11px] text-dim';
const Heading = ({ children }: { children: ReactNode }) => (
  <Row label=""><h3 className={small}>{children}</h3></Row>
);

const LIVE_ORDER: LiveType[] = ['shake', 'scale', 'rotation', 'tilt', 'sway', 'stretch', 'color', 'drip', 'shuffle', 'dust', 'distress', 'scribble', 'stopMotion'];

function AnimateTab({ clip }: { clip: Clip }) {
  const { motion, editMotion } = useText(clip);
  const { scope = 'letter', order = 'auto', between = 0.08, offset = 0 } = motion.liveTiming ?? {};
  const timing = (patch: TextMotion['liveTiming']) => editMotion((m) => ({ ...m, liveTiming: { ...m.liveTiming, ...patch } }));
  return (
    <>
      <InOut clip={clip} />
      <Section title="Animate Effects">
        {ANIMATE_GROUPS.map(([name, types]) => (
          <div key={name} className="grid gap-1">
            <Heading>{name}</Heading>
            {types.map((type) => <EffectRow key={type} type={type} clip={clip} />)}
          </div>
        ))}
      </Section>
      <Section title="Live Motion">
        <Row label="Scope">
          <Choices label="Live scope" options={SCOPES} value={scope} onChange={(v: TextScope) => editor().commit(timing({ scope: v }))} />
        </Row>
        <Row label="Order">
          <select className="field" aria-label="Live order" value={order} onChange={(e) => editor().commit(timing({ order: e.target.value as typeof order }))}>
            {ORDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Row>
        <Slider label="Delay between" value={between} min={0} max={1} step={0.01} reset={0.08} onEdit={(v) => timing({ between: v })} />
        <Slider label="Time offset" value={offset} min={-5} max={5} step={0.05} reset={0} onEdit={(v) => timing({ offset: v })} />
        <div className="px-2.5 py-1">
          <button className="btn w-full rounded-[3px]" onClick={() => editor().commit(timing({ seed: 1 + Math.floor(Math.random() * 1e6) }))}>Random Offset</button>
        </div>
        {LIVE_ORDER.map((type) => {
          const stored = motion.live[type];
          const edit = (change: Knobs) => editMotion((m) => ({ ...m, live: { ...m.live, [type]: { ...m.live[type], ...change } } }));
          return (
            <div key={type} className={`grid gap-1 ${stored?.on ? 'border-y border-line/60 bg-black/8 py-1' : ''}`}>
              <Check label={LIVE[type].name} on={!!stored?.on} onChange={(on) => editor().commit(edit({ on }))} />
              {stored?.on && <KnobRows of={LIVE[type]} values={stored} onEdit={edit} />}
            </div>
          );
        })}
      </Section>
    </>
  );
}

// --- Style ---

const sameLook = (a: TextStyle['finish'], b: TextStyle['finish']) => JSON.stringify(a) === JSON.stringify(b);

function StyleTab({ clip }: { clip: Clip }) {
  const { text, edit } = useText(clip);
  const look = Object.entries(LOOKS).find(([, finish]) => sameLook(finish, text.finish))?.[0];
  const plain = !Object.values(text.finish ?? {}).some((k) => k?.on);
  return (
    <>
      <Section title="Styles">
        <div className="grid grid-cols-4 gap-1.5 px-2.5 pb-1">
          {[['Off', undefined] as const, ...Object.entries(LOOKS)].map(([name, finish]) => {
            const on = finish ? look === name : plain;
            const g = finish?.gradient;
            return (
              <button
                key={name}
                aria-pressed={on}
                className={`truncate rounded-[3px] border px-1 py-1 text-[11px] ${on ? 'border-mark text-bright' : 'border-black/60 hover:text-bright'}`}
                onClick={() => editor().commit(edit((t) => ({ ...t, finish })))}
              >
                <span className="mb-1 block h-4 rounded-[2px]" style={{ background: g ? `linear-gradient(${g.a}, ${g.b}, ${g.c})` : '#1c1d1f' }} />
                {name}
              </button>
            );
          })}
        </div>
      </Section>
      {(Object.keys(FINISH) as FinishType[]).map((type) => {
        const stored = text.finish?.[type];
        const change = (patch: Knobs) => edit((t) => ({ ...t, finish: { ...t.finish, [type]: { ...t.finish?.[type], ...patch } } }));
        return (
          <Section key={type} title={FINISH[type].name} enabled={!!stored?.on} onToggle={() => editor().commit(change({ on: !stored?.on }))}>
            {stored?.on && <KnobRows of={FINISH[type]} values={stored} onEdit={change} />}
          </Section>
        );
      })}
    </>
  );
}

// --- Tools ---

function ToolsTab({ clip }: { clip: Clip }) {
  const { text, motion, editMotion, edit } = useText(clip);
  const own = ownPresets((s) => s.presets);
  const [name, setName] = useState('');
  const playhead = useEditor((s) => s.playhead);
  const words = text.content.trim().split(/\s+/).filter(Boolean);
  const sync = motion.sync ?? [];
  const now = (playhead - clip.start) / 1e6;
  const inside = playhead >= clip.start && playhead < clipEnd(clip);
  const mark = () => editor().commit(editMotion((m) => ({ ...m, in: true, synced: true, sync: [...(m.sync ?? []), now].slice(0, words.length) })));
  const count = motion.counter;
  const counter = (change: Knobs) => editMotion((m) => ({ ...m, counter: { ...m.counter, ...change } }));
  return (
    <>
      <Section title="Presets">
        <Row label="Apply">
          <select
            className="field"
            aria-label="Apply a preset"
            value=""
            onChange={(e) => {
              const [group, index] = e.target.value.split('|');
              const list = group === 'own' ? own : TEXT_PRESETS[+group][1];
              editor().commit(edit((t) => restyle(t, list[+index].style)));
            }}
          >
            <option value="" disabled>Choose a preset…</option>
            {own.length > 0 && <optgroup label="Mine">{own.map((p, i) => <option key={p.name} value={`own|${i}`}>{p.name}</option>)}</optgroup>}
            {TEXT_PRESETS.map(([group, list], g) => (
              <optgroup key={group} label={group}>{list.map((p, i) => <option key={p.name} value={`${g}|${i}`}>{p.name}</option>)}</optgroup>
            ))}
          </select>
        </Row>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            savePreset({ name: name.trim(), style: text, at: { x: clip.transform.x, y: clip.transform.y } });
            setName('');
          }}
        >
          <Row label="Save as">
            <span className="flex gap-1.5">
              <input className="field min-w-0 flex-1" aria-label="Preset name" placeholder="Name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn !h-5.5 rounded-[3px] !px-3" disabled={!name.trim()}>Save</button>
            </span>
          </Row>
        </form>
      </Section>
      <Section title="Sync to Voice">
        <p className="px-3 pb-1 text-dim">Play the video and press the button as each word is said. Captions made from speech already have their times.</p>
        <div className="flex gap-1.5 px-2.5">
          <button className="btn min-w-0 flex-1 rounded-[3px]" disabled={!inside || sync.length >= words.length} onClick={mark}>
            <span className="truncate">{sync.length < words.length ? `Next word: ${words[sync.length]}` : 'All words are set'}</span>
          </button>
          <button className="btn rounded-[3px] !px-3" disabled={!sync.length} onClick={() => editor().commit(editMotion((m) => ({ ...m, sync: undefined })))}>Clear</button>
        </div>
        <Row label="Words set"><span className="text-bright tabular-nums">{Math.min(sync.length, words.length)} of {words.length}</span></Row>
        {sync.length > 0 && <Check label="Use these times" on={!!motion.synced} onChange={(synced) => editor().commit(editMotion((m) => ({ ...m, synced })))} />}
      </Section>
      <Section title="Counter">
        <p className="px-3 pb-1 text-dim">{/\d/.test(text.content) ? 'Counts to the first number in the text, written the same way.' : 'Put a number in the text, such as $12,500 or 0:30.'}</p>
        <Check label="Count" on={!!count?.on} onChange={(on) => editor().commit(counter({ on }))} />
        {count?.on && <KnobRows of={COUNTER} values={count} onEdit={counter} />}
      </Section>
    </>
  );
}

// --- All of it ---

const TABS = ['Text', 'Animate', 'Style', 'Tools', 'Settings'] as const;
let lastTab: (typeof TABS)[number] = 'Text';

/** Everything about a title. `settings` is what it shares with other clips. */
export function TextPanel({ clip, settings }: { clip: Clip; settings: ReactNode }) {
  const [tab, setTab] = useState(lastTab);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    lastTab = tab;
    top.current?.parentElement?.scrollTo(0, 0);
  }, [tab]);
  return (
    <>
      <div ref={top} role="tablist" aria-label="Title settings" className="sticky top-0 z-2 flex border-b border-line bg-base px-2">
        {TABS.map((name) => (
          <button
            key={name}
            role="tab"
            aria-selected={tab === name}
            className={`h-7.5 min-w-0 flex-1 truncate border-b ${tab === name ? 'border-mark text-bright' : 'border-transparent text-dim hover:text-bright'}`}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 'Text' && <TextTab key={clip.id} clip={clip} />}
      {tab === 'Animate' && <AnimateTab clip={clip} />}
      {tab === 'Style' && <StyleTab clip={clip} />}
      {tab === 'Tools' && <ToolsTab clip={clip} />}
      {tab === 'Settings' && settings}
    </>
  );
}

