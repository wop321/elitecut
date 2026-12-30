import { PAGES, openPage, toggleFullscreen } from '../app/actions';
import { projectDuration } from '../model/ops';
import { editor, useEditor, type Page } from '../state/store';
import { Icon, Logo, type IconName } from './Icon';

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
      className={`flex h-full items-center gap-2 px-3 hover:text-bright disabled:opacity-40 ${on ? 'bg-raised text-bright' : ''}`}
    >
      <span className={on ? 'text-mark' : ''}>
        <Icon name={icon} size={18} />
      </span>
      <span className="hidden min-[1100px]:inline">{label}</span>
    </button>
  );
}

/** Pages with the library panel on the left, and with the inspector or mixer on the right. */
export const BROWSER_PAGES: Page[] = ['cut', 'edit', 'fusion', 'fairlight'];
export const SIDE_PAGES: Page[] = ['cut', 'edit'];

const PAGE_ICONS: Record<Page, IconName> = {
  media: 'media',
  photo: 'photo',
  cut: 'editPage',
  edit: 'timeline',
  fusion: 'effects',
  color: 'color',
  fairlight: 'audio',
  deliver: 'deliver',
};

export function PanelBar() {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const saved = useEditor((s) => s.saved);
  const page = useEditor((s) => s.page);
  const name = useEditor((s) => s.project.name ?? 'New Project');
  const empty = useEditor((s) => projectDuration(s.project) === 0);
  const { set, commit } = editor();
  const left = (value: typeof browser) => () => set({ browser: browser === value ? null : value });
  const right = (value: typeof side) => () => set({ side: side === value ? null : value });

  return (
    <header className="grid h-8 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-y border-line bg-base">
      <div className="flex h-full divide-x divide-line">
        {BROWSER_PAGES.includes(page) && (
          <>
        <Tab icon="pool" label="Media Pool" on={browser === 'media'} onClick={left('media')} />
        <Tab icon="transitions" label="Transitions" on={browser === 'transitions'} onClick={left('transitions')} />
        <Tab icon="titles" label="Titles" on={browser === 'titles'} onClick={left('titles')} />
        <Tab icon="effects" label="Effects" on={browser === 'effects'} onClick={left('effects')} />
          </>
        )}
      </div>
      <div className="flex items-center gap-2 px-3">
        <input
          key={name}
          aria-label="Project name"
          defaultValue={name}
          maxLength={60}
          className="field-sizing-content max-w-64 rounded-sm bg-transparent px-1 text-right text-[13px] font-semibold text-bright"
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const value = e.target.value.trim();
            if (!value) e.target.value = name;
            else if (value !== name) commit((p) => ({ ...p, name: value }));
          }}
        />
        <span className="w-14 text-dim">{saved ? 'Saved' : 'Edited'}</span>
      </div>
      <div className="flex h-full justify-end divide-x divide-line">
        <Tab icon="export" label="Quick Export" disabled={empty} onClick={() => set({ dialog: 'export' })} />
        <Tab icon="fullscreen" label="Full Screen" onClick={toggleFullscreen} />
        {SIDE_PAGES.includes(page) && (
          <>
        <Tab icon="mixer" label="Mixer" on={side === 'mixer'} onClick={right('mixer')} />
        <Tab icon="inspector" label="Inspector" on={side === 'inspector'} onClick={right('inspector')} />
          </>
        )}
      </div>
    </header>
  );
}

export function PageBar() {
  const current = useEditor((s) => s.page);
  const settings = useEditor((s) => s.project.settings);
  return (
    <footer className="grid h-11 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-t border-line bg-base">
      <span className="flex items-center gap-2 pl-3 text-[13px] font-semibold text-bright">
        <Logo size={24} />
        EliteCut
      </span>
      <nav aria-label="Pages" className="flex h-full">
        {PAGES.map(([page, name], i) => {
          const on = current === page;
          return (
            <button
              key={page}
              title={`${name} (Shift+${i + 1})`}
              aria-current={on ? 'page' : undefined}
              onClick={() => openPage(page)}
              className={`flex h-full w-19 flex-col items-center justify-center gap-0.5 border-t-2 text-[11px] leading-none ${
                on ? 'border-mark bg-panel text-bright' : 'border-transparent hover:text-bright'
              }`}
            >
              <span className={on ? 'text-mark' : ''}>
                <Icon name={PAGE_ICONS[page]} size={19} />
              </span>
              {name}
            </button>
          );
        })}
      </nav>
      <div className="flex items-center justify-end gap-2 pr-2">
        <span className="hidden truncate text-[11px] text-dim tabular-nums min-[1000px]:inline">
          {settings.width}×{settings.height}, {settings.fps} fps
        </span>
        <button className="tool" title="Project settings" aria-label="Project settings" onClick={() => editor().set({ dialog: 'settings' })}>
          <Icon name="settings" size={18} />
        </button>
      </div>
    </footer>
  );
}
