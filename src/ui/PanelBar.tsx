import { PAGES, openPage, toggleFullscreen, togglePanel } from '../app/actions';
import { projectDuration } from '../model/ops';
import { editor, useEditor, type EditorState, type Page } from '../state/store';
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
      className={`flex h-full items-center gap-2.5 px-3 hover:text-bright disabled:opacity-40 ${on ? 'text-bright' : 'text-dim'}`}
    >
      <Icon name={icon} size={20} />
      <span className="hidden whitespace-nowrap min-[1100px]:inline">{label}</span>
    </button>
  );
}

type Toggle = [icon: IconName, label: string, panel: { browser: EditorState['browser'] } | { side: EditorState['side'] } | string];

const POOL: Toggle = ['pool', 'Media Pool', { browser: 'media' }];
const EFFECTS: Toggle = ['effects', 'Effects', { browser: 'effects' }];
const INDEX: Toggle = ['list', 'Index', { browser: 'index' }];
const MIXER: Toggle = ['mixer', 'Mixer', { side: 'mixer' }];
const METADATA: Toggle = ['tag', 'Metadata', { side: 'metadata' }];
const INSPECTOR: Toggle = ['sliders', 'Inspector', { side: 'inspector' }];

/** The panels each page can show, left and right of the project name. */
const PANELS: Record<Page, [left: Toggle[], right: Toggle[]]> = {
  media: [[['storage', 'Media Storage', 'media.storage']], [['audio', 'Audio', 'media.audio'], ['tag', 'Metadata', 'media.metadata']]],
  photo: [[POOL, ['gallery', 'Photo Album', 'photo.album']], [INSPECTOR]],
  cut: [[POOL, ['transitions', 'Transitions', { browser: 'transitions' }], ['titles', 'Titles', { browser: 'titles' }], EFFECTS], [MIXER, INSPECTOR]],
  edit: [[POOL, EFFECTS, INDEX], [MIXER, METADATA, INSPECTOR]],
  fusion: [[POOL, EFFECTS, ['clips', 'Clips', 'fusion.clips'], ['node', 'Nodes', 'fusion.nodes']], [INSPECTOR]],
  color: [[['picture', 'Gallery', 'color.gallery'], ['clips', 'Clips', 'color.clips']], [['node', 'Nodes', 'color.nodes']]],
  fairlight: [[POOL, INDEX], [MIXER, ['meters', 'Meters', 'fairlight.meters'], INSPECTOR]],
  deliver: [[['sliders', 'Render Settings', 'deliver.settings'], ['clips', 'Clips', 'deliver.clips']], [['queue', 'Render Queue', 'deliver.queue']]],
};

function PanelTab({ toggle: [icon, label, panel] }: { toggle: Toggle }) {
  const on = useEditor((s) => {
    if (typeof panel === 'string') return !s.hidden.includes(panel);
    if ('side' in panel) return s.side === panel.side;
    // On this page, Effects also holds titles and transitions.
    const all = s.page === 'edit' && panel.browser === 'effects' && (s.browser === 'titles' || s.browser === 'transitions');
    return all || s.browser === panel.browser;
  });
  const flip = () => {
    if (typeof panel === 'string') togglePanel(panel);
    else if ('browser' in panel) editor().set({ browser: on ? null : panel.browser });
    else editor().set({ side: on ? null : panel.side });
  };
  return <Tab icon={icon} label={label} on={on} onClick={flip} />;
}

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

const RUN = 'flex h-full py-px divide-x divide-black';

export function PanelBar() {
  const saved = useEditor((s) => s.saved);
  const page = useEditor((s) => s.page);
  const name = useEditor((s) => s.project.name ?? 'New Project');
  const empty = useEditor((s) => projectDuration(s.project) === 0);
  const { set, commit } = editor();
  const [left, right] = PANELS[page];

  return (
    <header className="grid h-9 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-t border-line bg-chrome">
      <div className={`${RUN} pl-1.5`}>
        {left.map((t) => <PanelTab key={t[1]} toggle={t} />)}
      </div>
      <div className="relative flex items-center px-3">
        <input
          key={name}
          aria-label="Project name"
          defaultValue={name}
          maxLength={60}
          className="field-sizing-content max-w-64 rounded-sm bg-transparent px-1 text-center text-[14.5px] font-semibold text-bright"
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const value = e.target.value.trim();
            if (!value) e.target.value = name;
            else if (value !== name) commit((p) => ({ ...p, name: value }));
          }}
        />
        {!saved && <span className="absolute left-full border-l border-raised pl-2.5 text-dim">Edited</span>}
      </div>
      <div className={`${RUN} justify-end pr-1`}>
        {page !== 'media' && page !== 'fusion' && (
          <Tab icon="export" label="Quick Export" disabled={empty} onClick={() => set({ dialog: 'export' })} />
        )}
        {page === 'cut' && <Tab icon="fullscreen" label="Full Screen" onClick={toggleFullscreen} />}
        {right.map((t) => <PanelTab key={t[1]} toggle={t} />)}
      </div>
    </header>
  );
}

export function PageBar() {
  const current = useEditor((s) => s.page);
  return (
    <footer className="grid h-8.25 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-t border-line bg-chrome">
      <span className="flex items-center gap-2 pl-5.5 text-[13px] font-semibold text-bright">
        <Logo size={20} />
        EliteCut
      </span>
      <nav aria-label="Pages" className="flex h-full">
        {PAGES.map(([page, name], i) => {
          const on = current === page;
          return (
            <button
              key={page}
              title={`${name} (Shift+${i + 1})`}
              aria-label={name}
              aria-current={on ? 'page' : undefined}
              onClick={() => openPage(page)}
              className={`grid h-full w-[clamp(44px,6.5vw,100px)] place-items-center border-b-2 pt-0.5 ${
                on ? 'border-mark bg-black text-bright' : 'border-transparent text-dim hover:text-bright'
              }`}
            >
              <Icon name={PAGE_ICONS[page]} size={20} tinted={on} />
            </button>
          );
        })}
      </nav>
      <div className="flex items-center justify-end pr-4.5">
        <button className="tool" title="Project settings" aria-label="Project settings" onClick={() => editor().set({ dialog: 'settings' })}>
          <Icon name="settings" size={18} />
        </button>
      </div>
    </footer>
  );
}
