import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Project } from '../model/types';
import { editor } from '../state/store';

type Edit = (p: Project) => Project;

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
  const apply = (edit: Edit) => {
    if (before.current) editor().preview(edit(editor().project));
    else editor().commit(edit);
  };
  return { begin, end, apply };
}

export interface NumberProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Change per pixel dragged and per arrow key. */
  step?: number;
  /** Decimals shown. */
  digits?: number;
  /** Colour of the line under the value, for channel fields. */
  accent?: string;
  className?: string;
  onEdit(value: number): Edit;
}

/** A value box: drag sideways to change it, click to type. */
export function NumberBox({ label, value, min, max, step = 1, digits = 0, accent, className = 'w-13', onEdit }: NumberProps) {
  const { begin, end, apply } = useGesture();
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.max(min, Math.min(max, n));

  const press = (e: PointerEvent<HTMLInputElement>) => {
    const box = e.currentTarget;
    if (e.button !== 0 || document.activeElement === box) return;
    e.preventDefault();
    const { clientX } = e;
    const start = value;
    let moved = false;
    box.setPointerCapture(e.pointerId);
    box.onpointermove = (m) => {
      const dx = m.clientX - clientX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) begin();
      moved = true;
      apply(onEdit(clamp(start + dx * step * (m.shiftKey ? 0.1 : 1))));
    };
    box.onlostpointercapture = () => {
      box.onpointermove = null;
      box.onlostpointercapture = null;
      if (moved) end();
      else box.focus();
    };
  };
  const finish = () => {
    const n = Number(draft?.replace(',', '.'));
    if (draft?.trim() && Number.isFinite(n) && n !== Number(value.toFixed(digits))) apply(onEdit(clamp(n)));
    setDraft(null);
  };

  return (
    <input
      aria-label={label}
      title="Drag to change, click to type"
      inputMode="decimal"
      className={`value ${className}`}
      style={accent ? { borderBottomColor: accent } : undefined}
      value={draft ?? value.toFixed(digits)}
      onPointerDown={press}
      onFocus={(e) => {
        setDraft(value.toFixed(digits));
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(value.toFixed(digits));
        const by = { ArrowUp: step, ArrowDown: -step }[e.key];
        if (!by) return;
        e.preventDefault();
        const next = clamp(value + by * (e.shiftKey ? 10 : 1));
        setDraft(next.toFixed(digits));
        apply(onEdit(next));
      }}
    />
  );
}

/** A ridged strip that is rolled sideways, for values without a natural end stop. */
export function JogWheel({ label, value, min, max, step, onEdit, reset = 0 }: NumberProps & { step: number; reset?: number }) {
  const { begin, end, apply } = useGesture();
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const wheel = e.currentTarget;
    const { clientX } = e;
    wheel.setPointerCapture(e.pointerId);
    begin();
    wheel.onpointermove = (m) => apply(onEdit(clamp(value + (m.clientX - clientX) * step)));
    wheel.onlostpointercapture = () => {
      wheel.onpointermove = null;
      wheel.onlostpointercapture = null;
      end();
    };
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className="jog"
      style={{ backgroundPositionX: `${value / step}px, 0` }}
      onPointerDown={press}
      onDoubleClick={() => apply(onEdit(reset))}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -step, ArrowRight: step }[e.key];
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        apply(onEdit(clamp(value + by)));
      }}
    />
  );
}

/** Resets one value or group. */
export function Reset({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick(): void }) {
  return (
    <button className="mini" title={`Reset ${label}`} aria-label={`Reset ${label}`} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path d="M4.500 3.500A5.500 5.500 0 1 1 2.500 8M2 2.500l2.500 1L3.500 6" fill="none" stroke="currentColor" strokeWidth="1.200" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

interface SectionProps {
  title: string;
  children: ReactNode;
  /** Shows an on/off switch in the header. */
  enabled?: boolean;
  onToggle?(): void;
  /** Buttons at the right of the header. */
  actions?: ReactNode;
}

/** A collapsible group of parameters. */
export function Section({ title, children, enabled, onToggle, actions }: SectionProps) {
  const [open, setOpen] = useState(true);
  return (
    <section className="border-b border-line">
      <div className="flex h-7 items-center gap-2 px-2.5">
        {onToggle && (
          <button role="switch" aria-checked={enabled} aria-label={`${title} on`} className="switch" onClick={onToggle} />
        )}
        <button aria-expanded={open} className="flex-1 truncate text-left font-semibold text-bright" onClick={() => setOpen(!open)}>
          {title}
        </button>
        {actions}
      </div>
      {open && <div className={`grid gap-1 pb-2.5 ${enabled === false ? 'opacity-45' : ''}`}>{children}</div>}
    </section>
  );
}

/** Right-aligned label, then the control. */
export function Row({ label, children, end }: { label: string; children: ReactNode; end?: ReactNode }) {
  return (
    <div className="grid min-h-6 grid-cols-[minmax(64px,34%)_minmax(0,1fr)_auto] items-center gap-2 pr-1.5 pl-2">
      <span className="truncate text-right text-ink">{label}</span>
      {children}
      {end ?? <span className="w-5" />}
    </div>
  );
}

interface SliderProps extends Omit<NumberProps, 'className' | 'accent'> {
  /** Value restored by the reset button. */
  reset?: number;
  /** Extra button before the reset button, such as a keyframe diamond. */
  extra?: ReactNode;
}

/** One parameter: label, slider, value box, reset. */
export function Slider({ label, value, min, max, step = 1, digits = step < 1 ? 2 : 0, reset, extra, onEdit }: SliderProps) {
  const { begin, end, apply } = useGesture();
  const fraction = ((value - min) / (max - min)) * 100;
  return (
    <Row
      label={label}
      end={
        <span className="flex items-center">
          {extra}
          {reset === undefined ? <span className="w-5" /> : (
            <Reset label={label} disabled={Math.abs(value - reset) < step / 100} onClick={() => apply(onEdit(reset))} />
          )}
        </span>
      }
    >
      <span className="flex items-center gap-2">
        <input
          type="range"
          aria-label={label}
          className="min-w-0 flex-1"
          style={{ '--at': `${fraction}%` } as React.CSSProperties}
          {...{ min, max, step, value }}
          onPointerDown={begin}
          onPointerUp={end}
          onPointerCancel={end}
          onChange={(e) => apply(onEdit(e.target.valueAsNumber))}
        />
        <NumberBox {...{ label, value, min, max, step, digits, onEdit }} />
      </span>
    </Row>
  );
}
