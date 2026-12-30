import { toggleFullscreen } from '../app/actions';
import { projectDuration } from '../model/ops';
import { editor, useEditor } from '../state/store';
import { Icon, type IconName } from './Icon';

interface TabProps {
  icon: IconName;
  label: string;
  on?: boolean;
  disabled?: boolean;
  onClick(): void;
}

function Tab({ icon, label, on, disabled, onClick }: TabProps) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      aria-label={label}
      title={label}
      className={`flex h-6.5 items-center gap-2.5 px-3.5 hover:text-bright disabled:opacity-40 ${on ? 'text-bright' : ''}`}
    >
      <Icon name={icon} size={22} />
      <span className="hidden min-[1100px]:inline">{label}</span>
    </button>
  );
}

export function PanelBar() {
  const { browser, side, saved } = {
    browser: useEditor((s) => s.browser),
    side: useEditor((s) => s.side),
    saved: useEditor((s) => s.saved),
  };
  const name = useEditor((s) => s.project.name ?? 'New Project');
  const empty = useEditor((s) => projectDuration(s.project) === 0);
  const { set, commit } = editor();
  const left = (value: typeof browser) => () => set({ browser: browser === value ? null : value });
  const right = (value: typeof side) => () => set({ side: side === value ? null : value });

  return (
    <header className="grid h-10.5 grid-cols-[1fr_auto_1fr] items-center border-y border-line bg-base">
      <div className="flex divide-x divide-black">
        <Tab icon="pool" label="Media Pool" on={browser === 'media'} onClick={left('media')} />
        <Tab icon="transitions" label="Transitions" on={browser === 'transitions'} onClick={left('transitions')} />
        <Tab icon="titles" label="Titles" on={browser === 'titles'} onClick={left('titles')} />
      </div>
      <div className="flex items-center gap-3">
        <input
          key={name}
          aria-label="Project name"
          defaultValue={name}
          maxLength={60}
          className="field-sizing-content max-w-64 rounded-sm bg-transparent px-1 text-right text-[15px] font-semibold text-bright"
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const value = e.target.value.trim();
            if (!value) e.target.value = name;
            else if (value !== name) commit((p) => ({ ...p, name: value }));
          }}
        />
        <span className="w-16 border-l border-[#3c3c44] pl-3 text-dim">{saved ? 'Saved' : 'Edited'}</span>
      </div>
      <div className="flex justify-end divide-x divide-black">
        <Tab icon="export" label="Quick Export" disabled={empty} onClick={() => set({ dialog: 'export' })} />
        <Tab icon="fullscreen" label="Full Screen" onClick={toggleFullscreen} />
        <Tab icon="mixer" label="Mixer" on={side === 'mixer'} onClick={right('mixer')} />
        <Tab icon="inspector" label="Inspector" on={side === 'inspector'} onClick={right('inspector')} />
      </div>
    </header>
  );
}

export function PageBar() {
  const dialog = useEditor((s) => s.dialog);
  const empty = useEditor((s) => projectDuration(s.project) === 0);
  const { set } = editor();
  const page = (on: boolean) =>
    `flex h-full w-26 items-center justify-center gap-2 border-b-2 disabled:opacity-40 ${
      on ? 'border-mark bg-black text-bright' : 'border-transparent hover:text-bright'
    }`;
  return (
    <footer className="grid h-9 grid-cols-[1fr_auto_1fr] items-center border-t border-line bg-base">
      <span className="pl-6 text-sm font-semibold">EliteCut</span>
      <nav aria-label="Pages" className="flex h-full">
        <button className={page(dialog !== 'export')} aria-current={dialog !== 'export' ? 'page' : undefined} onClick={() => set({ dialog: null })}>
          <Icon name="editPage" /> Cut
        </button>
        <button className={page(dialog === 'export')} disabled={empty} onClick={() => set({ dialog: 'export' })}>
          <Icon name="deliver" /> Deliver
        </button>
      </nav>
      <div className="flex justify-end pr-3">
        <button className="tool" title="Project settings" aria-label="Project settings" onClick={() => set({ dialog: 'settings' })}>
          <Icon name="settings" />
        </button>
      </div>
    </footer>
  );
}
