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

/** Two panels one above the other, with an edge to drag. Each page remembers its own split. */
export function Split({ name, start, children }: { name: string; start: number; children: [ReactNode, ReactNode] }) {
  const box = useRef<HTMLDivElement>(null);
  const key = `split.${name}`;
  const [top, setTop] = useState(() => Number(localStorage.getItem(key)) || start);
  const change = (value: number) => {
    const next = Math.max(20, Math.min(80, value));
    setTop(next);
    localStorage.setItem(key, String(next));
  };
  return (
    <div
      ref={box}
      className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)]"
      style={{ gridTemplateRows: `minmax(0,${top}fr) 1px minmax(0,${100 - top}fr)` }}
    >
      {children[0]}
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize panels"
        aria-orientation="horizontal"
        aria-valuenow={Math.round(top)}
        aria-valuemin={20}
        aria-valuemax={80}
        title="Drag to resize, double-click to reset"
        className="relative z-1 cursor-row-resize bg-line after:absolute after:inset-x-0 after:-inset-y-1"
        onDoubleClick={() => change(start)}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = box.current!.getBoundingClientRect();
          change(((e.clientY - rect.top) / rect.height) * 100);
        }}
        onKeyDown={(e) => {
          const by = { ArrowUp: -2, ArrowDown: 2 }[e.key];
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          change(top + by);
        }}
      />
      {children[1]}
    </div>
  );
}
