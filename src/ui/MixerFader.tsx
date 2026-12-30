import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Project } from '../model/types';
import { useGesture } from './fields';

type Edit = (p: Project) => Project;

/** Track levels are multipliers from 0 to 2. */
const MAX_VOLUME = 2;
const MAX_DB = 20 * Math.log10(MAX_VOLUME);
/** Anything this quiet counts as off. */
const OFF = -60;

const toDb = (volume: number) => (volume > 0 ? Math.max(OFF, 20 * Math.log10(volume)) : OFF);
const toVolume = (db: number) => (db <= OFF ? 0 : Math.min(MAX_VOLUME, 10 ** (db / 20)));
const dbText = (volume: number) => {
  const db = toDb(volume);
  return db <= OFF ? '-inf' : `${db >= 0.05 ? '+' : ''}${db.toFixed(1).replace('-0.0', '0.0')}`;
};

/** Fader travel: most of it covers the levels around 0 dB. */
const TRAVEL = [
  [OFF, 0],
  [-50, 0.05],
  [-40, 0.12],
  [-30, 0.22],
  [-20, 0.36],
  [-10, 0.56],
  [-5, 0.68],
  [0, 0.8],
  [MAX_DB, 1],
];
export const FADER_MARKS = [6, 0, -5, -10, -20, -30, -40, -50];

function interpolate(value: number, from: 0 | 1, to: 0 | 1) {
  const i = Math.max(1, TRAVEL.findIndex((point) => value <= point[from]));
  const last = value >= TRAVEL.at(-1)![from] ? TRAVEL.length - 1 : i;
  const [a, b] = [TRAVEL[last - 1], TRAVEL[last]];
  const t = Math.max(0, Math.min(1, (value - a[from]) / (b[from] - a[from])));
  return a[to] + t * (b[to] - a[to]);
}
export const faderTaper = (db: number) => interpolate(db, 0, 1);
const faderDb = (fraction: number) => interpolate(fraction, 1, 0);

interface TravelProps {
  label: string;
  /** The value in words. */
  text: string;
  value: number;
  min: number;
  max: number;
  /** Position of the cap, 0..1. */
  fraction: number;
  vertical?: boolean;
  /** Length of the cap in pixels. */
  cap: number;
  className?: string;
  /** Value after a key press, or undefined for keys it does not use. */
  onKey(e: KeyboardEvent): Edit | undefined;
  onMove(fraction: number): Edit;
  onReset: Edit;
  children: ReactNode;
}

/** A cap that slides along a slot. Hold Shift for fine moves, double click to reset. */
function Travel({ label, text, value, min, max, fraction, vertical, cap, className, onKey, onMove, onReset, children }: TravelProps) {
  const { begin, end, apply } = useGesture();
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const slot = e.currentTarget;
    const rect = slot.getBoundingClientRect();
    const length = (vertical ? rect.height : rect.width) - cap;
    const along = (p: { clientX: number; clientY: number }) =>
      vertical ? rect.bottom - cap / 2 - p.clientY : p.clientX - rect.left - cap / 2;
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    let last = along(e);
    let at = fraction;
    let moved = false;
    slot.setPointerCapture(e.pointerId);
    begin();
    // Pressing the slot brings the cap there. Pressing the cap leaves it alone.
    if (Math.abs(last - fraction * length) > cap / 2) apply(onMove((at = clamp(last / length))));
    slot.onpointermove = (m) => {
      const now = along(m);
      if (!moved && Math.abs(now - last) < 2) return;
      moved = true;
      at += ((now - last) / length) * (m.shiftKey ? 0.1 : 1);
      last = now;
      apply(onMove(clamp(at)));
    };
    slot.onlostpointercapture = () => {
      slot.onpointermove = null;
      slot.onlostpointercapture = null;
      end();
    };
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      title="Double click to reset, Shift for fine moves"
      className={`touch-none ${className}`}
      onPointerDown={press}
      onDoubleClick={() => apply(onReset)}
      onKeyDown={(e) => {
        const edit = onKey(e);
        if (!edit) return;
        e.preventDefault();
        e.stopPropagation();
        apply(edit);
      }}
    >
      {children}
    </div>
  );
}

const CAP = 34;

/** Margin that lines a scale up with the cap: half of its length at each end. */
export const FADER_INSET = 'my-[17px]';

interface LevelProps {
  /** Track name, for screen readers. */
  name: string;
  /** Multiplier, 0 to 2. */
  value: number;
  onEdit(value: number): Edit;
}

export function Fader({ name, value, onEdit }: LevelProps) {
  const db = toDb(value);
  const to = (next: number) => onEdit(toVolume(Math.round(next * 10) / 10));
  const fraction = faderTaper(db);
  return (
    <Travel
      vertical
      label={`${name} volume`}
      text={`${dbText(value)} dB`}
      value={Math.round(db * 10) / 10}
      min={OFF}
      max={6}
      cap={CAP}
      fraction={fraction}
      className="relative h-full w-6 cursor-ns-resize"
      onMove={(f) => (f >= 1 ? onEdit(MAX_VOLUME) : to(faderDb(f)))}
      onReset={onEdit(1)}
      onKey={(e) => {
        const step = e.shiftKey ? 0.1 : 1;
        const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: 6, PageDown: -6 }[e.key];
        if (e.key === 'Home') return onEdit(0);
        if (e.key === 'End') return onEdit(MAX_VOLUME);
        return by ? to(Math.min(MAX_DB, Math.max(OFF, db + by))) : undefined;
      }}
    >
      <span className="absolute top-2 bottom-2 left-1/2 w-1 -translate-x-1/2 border-x border-[#3a3a41] bg-[#08080a]" />
      <svg
        viewBox="0 0 22 34"
        width="22"
        height={CAP}
        aria-hidden="true"
        className="absolute left-px"
        style={{ top: `calc(${1 - fraction} * (100% - ${CAP}px))` }}
      >
        <rect x="0.500" y="0.500" width="21" height="33" rx="2" fill="#5d5d66" stroke="#0a0a0c" />
        <path d="M1 8h20V3a2 2 0 0 0-2-2H3a2 2 0 0 0-2 2z" fill="#7d7d87" />
        <path d="M1 26h20v5a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" fill="#3d3d45" />
        <path d="M3 11.500h16M3 14h16M3 20h16M3 22.500h16" stroke="#3b3b43" />
        <path d="M1 17h20" stroke="#fff" strokeWidth="2" />
      </svg>
    </Travel>
  );
}

/** The fader's level in dB. Click to type a value. */
export function LevelBox({ name, value, onEdit }: LevelProps) {
  const { apply } = useGesture();
  const [draft, setDraft] = useState<string | null>(null);
  const text = dbText(value);
  const finish = () => {
    const typed = draft?.trim().replace(',', '.') ?? '';
    const db = /^-(inf|∞)/i.test(typed) ? OFF : Number(typed || NaN);
    if (typed !== text && Number.isFinite(db)) apply(onEdit(toVolume(db)));
    setDraft(null);
  };
  return (
    <input
      aria-label={`${name} level in dB`}
      title="Level in dB. Click to type."
      className="value w-12 cursor-text!"
      value={draft ?? text}
      onFocus={(e) => {
        setDraft(text);
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(text);
      }}
    />
  );
}

const PAN_CAP = 7;

/** Left and right balance, filled from the middle. */
export function Pan({ name, value, onEdit }: LevelProps) {
  const text = value ? `${value < 0 ? 'L' : 'R'}${Math.round(Math.abs(value) * 100)}` : 'C';
  const to = (next: number) => onEdit(Math.max(-1, Math.min(1, Math.round(next * 100) / 100)));
  const at = (v: number) => `calc(${PAN_CAP / 2}px + ${(v + 1) / 2} * (100% - ${PAN_CAP}px))`;
  return (
    <div>
      <div className="flex justify-between text-[11px]">
        Pan
        <span className="text-bright tabular-nums">{text}</span>
      </div>
      <Travel
        label={`${name} pan`}
        text={text}
        value={value}
        min={-1}
        max={1}
        cap={PAN_CAP}
        fraction={(value + 1) / 2}
        className="relative h-4 cursor-ew-resize"
        onMove={(f) => to(Math.abs(f - 0.5) < 0.03 ? 0 : f * 2 - 1)}
        onReset={onEdit(0)}
        onKey={(e) => {
          const step = e.shiftKey ? 0.01 : 0.05;
          const by = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
          if (e.key === 'Home') return onEdit(-1);
          if (e.key === 'End') return onEdit(1);
          return by ? to(value + by) : undefined;
        }}
      >
        <span className="absolute inset-x-0 top-1.5 h-1 bg-[#08080a]" />
        <span className="absolute top-0.5 left-1/2 h-3 w-px -translate-x-1/2 bg-[#5d5d66]" />
        <span
          className="absolute top-1.5 h-1 bg-[#a9a9b0]"
          style={{ left: at(Math.min(0, value)), right: `calc(100% - ${at(Math.max(0, value))})` }}
        />
        <span
          className="absolute top-0.5 h-3 -translate-x-1/2 rounded-[1px] border border-[#0a0a0c] bg-[#c4c4ca]"
          style={{ left: at(value), width: PAN_CAP }}
        />
      </Travel>
    </div>
  );
}
