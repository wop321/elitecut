import type { ReactNode } from 'react';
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
