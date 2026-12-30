import { useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface ToolProps {
  icon: IconName;
  /** Accessible name; also the tooltip, with the shortcut. */
  label: string;
  shortcut?: string;
  /** For toggles: whether it is on. */
  on?: boolean;
  disabled?: boolean;
  size?: number;
  onClick(): void;
}

/** Icon-only button. */
export function Tool({ icon, label, shortcut, on, disabled, size, onClick }: ToolProps) {
  return (
    <button
      className={`tool ${on ? 'text-bright' : ''}`}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}

/** A run of controls with a dark rule after it. */
export function Group({ children, end = false }: { children: ReactNode; end?: boolean }) {
  return (
    <div className={`flex h-full shrink-0 items-center gap-1 border-black/70 px-2 ${end ? 'border-l' : 'border-r'}`}>
      {children}
    </div>
  );
}

/**
 * The edge between two panels, one above the other in the same parent. Reports
 * the share of the height, in percent, that the upper one should have.
 */
export function Edge({ label, value, min, thick = 1, onChange, onReset }: {
  label: string;
  value: number;
  min: number;
  /** Height in pixels. */
  thick?: number;
  onChange: (share: number) => void;
  onReset: () => void;
}) {
  const grab = useRef(0);
  /** The share that puts the top of the edge at `y` on the screen. */
  const shareAt = (edge: HTMLElement, y: number) => {
    const { top, height } = edge.parentElement!.getBoundingClientRect();
    return Math.max(min, Math.min(100 - min, ((y - top) / (height - thick)) * 100));
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={100 - min}
      title="Drag to resize, double-click to reset"
      className="relative z-1 shrink-0 cursor-row-resize touch-none bg-line after:absolute after:inset-x-0 after:-inset-y-1"
      style={{ height: thick }}
      onDoubleClick={onReset}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        grab.current = e.clientY - e.currentTarget.getBoundingClientRect().top;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        onChange(shareAt(e.currentTarget, e.clientY - grab.current));
      }}
      onKeyDown={(e) => {
        const by = { ArrowUp: -0.02, ArrowDown: 0.02 }[e.key];
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        const edge = e.currentTarget;
        onChange(shareAt(edge, edge.getBoundingClientRect().top + by * edge.parentElement!.clientHeight));
      }}
    />
  );
}

/** Two panels one above the other, with an edge to drag. Each page remembers its own split. */
export function Split({ name, start, children }: { name: string; start: number; children: [ReactNode, ReactNode] }) {
  const key = `split.${name}`;
  const [top, setTop] = useState(() => Number(localStorage.getItem(key)) || start);
  const change = (next: number) => {
    setTop(next);
    localStorage.setItem(key, String(next));
  };
  return (
    <div
      className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)]"
      style={{ gridTemplateRows: `minmax(0,${top}fr) 1px minmax(0,${100 - top}fr)` }}
    >
      {children[0]}
      <Edge label="Resize panels" value={top} min={20} onChange={change} onReset={() => change(start)} />
      {children[1]}
    </div>
  );
}
