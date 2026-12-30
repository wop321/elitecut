import { useEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ASSET_MIME, targetClip, addAsset, addEffect, editActive, setTransition } from '../app/actions';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import { EFFECTS } from '../model/look';
import { clipEnd, findAsset } from '../model/ops';
import { player } from '../engine/player';
import type { Asset, EffectType, Project, TransitionType } from '../model/types';
import { deleteAsset, importFiles } from '../state/media';
import { startMask } from '../state/maskSession';
import { editor, useEditor, type Page } from '../state/store';
import { Group, Tool } from './controls';
import { clock, timecode } from './format';
import { Icon, type IconName } from './Icon';
import { EffectArt, TransitionArt, MaskArt } from './LibraryArt';
import { pickFiles } from './MenuBar';
import { TitleShelf } from './TitleShelf';
import { useTarget } from './useTarget';

const WAVE_BARS = 64;

export function Thumb({ asset }: { asset: Asset }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onVisuals(redraw), []);
  useEffect(() => {
    const visuals = getVisuals(asset.id);
    const canvas = ref.current;
    if (!visuals || !canvas) return;
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    if (asset.kind === 'audio') {
      const { peaks } = visuals;
      if (!peaks) return;
      ctx.fillStyle = '#5c8f5a';
      const each = peaks.length / WAVE_BARS;
      for (let i = 0; i < WAVE_BARS; i++) {
        const level = Math.max(...peaks.subarray(Math.floor(i * each), Math.floor((i + 1) * each) + 1));
        const h = Math.max(2, Math.sqrt(Math.min(1, level)) * height * 0.9);
        ctx.fillRect((i * width) / WAVE_BARS, (height - h) / 2, width / WAVE_BARS - 1, h);
      }
      return;
    }
    // A little way in, as many clips open on black.
    const image = visuals.thumbs[Math.floor(visuals.thumbs.length / 4)];
    if (!image) return;
    const scale = Math.min(width / asset.width, height / asset.height);
    const w = asset.width * scale;
    const h = asset.height * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }, [asset, version]);
  return (
    <canvas
      ref={ref}
      width={256}
      height={144}
      className={`block aspect-video w-full rounded-[3px] ${asset.kind === 'audio' ? 'bg-[#1d1e21]' : 'bg-black'}`}
    />
  );
}

type SortKey = 'added' | 'name' | 'duration';

const KIND_ICONS: Record<Asset['kind'], IconName> = { video: 'media', audio: 'audio', image: 'still' };
const KIND_NAMES: Record<Asset['kind'], string> = { video: 'Video', audio: 'Audio', image: 'Still' };
const COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_44px_48px] items-center gap-3 @min-[420px]:grid-cols-[minmax(0,1fr)_44px_76px_48px_64px]';
const WIDE = 'hidden @min-[420px]:block';

function Item({ asset, grid }: { asset: Asset; grid: boolean }) {
  const active = useEditor((s) => s.activeAsset === asset.id);
  const page = useEditor((s) => s.page);
  const missing = useEditor((s) => s.missing.includes(asset.id));
  const length = asset.duration ? clock(asset.duration / 1e6) : '';
  const frame = asset.width ? `${asset.width}×${asset.height}` : '';
  const details = missing ? 'File missing' : [length, frame].filter(Boolean).join(', ');
  return (
    <li>
      <button
        draggable
        aria-pressed={active}
        title={`${asset.name}\n${details}\n${page === 'cut' || page === 'edit' ? 'Double-click to open in the viewer, or drag to the timeline' : 'Double-click to add to the timeline'}`}
        onClick={() => editor().set({ activeAsset: asset.id, ...(page === 'media' && { viewer: 'source' as const }) })}
        onDoubleClick={() => (page === 'cut' || page === 'edit' ? editor().set({ viewer: 'source' }) : addAsset(asset))}
        onDragStart={(e) => {
          e.dataTransfer.setData(ASSET_MIME, asset.id);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        className={
          grid
            ? `block w-full ${active ? 'text-bright' : 'hover:text-bright'}`
            : `${COLUMNS} h-7 w-full px-2 text-left ${active ? 'bg-raised text-bright shadow-[inset_2px_0_var(--color-mark)]' : 'hover:bg-raised/40'}`
        }
      >
        {grid ? (
          <>
            <span className={`relative block overflow-hidden rounded-[3px] outline-1 -outline-offset-1 ${active ? 'outline-mark' : 'outline-transparent'}`}>
              <Thumb asset={asset} />
              <span className="absolute bottom-1 left-1 text-white [filter:drop-shadow(0_0_1px_#000)]">
                <Icon name={asset.kind === 'video' && asset.hasAudio ? 'audio' : KIND_ICONS[asset.kind]} size={13} />
              </span>
              {missing && <span className="absolute right-0 bottom-0 bg-black/70 px-1 text-[11px] text-alert">Missing</span>}
            </span>
            <span className="mt-1 block truncate text-center text-[11px]">{asset.name}</span>
          </>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-2">
              <span className="w-9 shrink-0">
                <Thumb asset={asset} />
              </span>
              <span className="truncate">{asset.name}</span>
            </span>
            <span className={missing ? 'text-alert' : 'text-dim'}>{missing ? 'Missing' : KIND_NAMES[asset.kind]}</span>
            <span className={`text-dim tabular-nums ${WIDE}`}>{frame}</span>
            <span className="text-right tabular-nums">{length}</span>
            <span className={`text-right text-dim tabular-nums ${WIDE}`}>{(asset.size / 1e6).toFixed(1)} MB</span>
          </>
        )}
      </button>
    </li>
  );
}

type Bin = { name: string; holds(a: Asset, p: Project): boolean };
const onTimeline = (a: Asset, p: Project) => p.tracks.some((t) => t.clips.some((c) => c.assetId === a.id));
const MASTER: Bin = { name: 'Master', holds: () => true };
/** Media is sorted into bins by what it is and how it is used. */
const BINS: Bin[] = [
  { name: 'Video', holds: (a) => a.kind === 'video' },
  { name: 'Audio', holds: (a) => a.kind === 'audio' },
  { name: 'Stills', holds: (a) => a.kind === 'image' },
];
const SMART_BINS: Bin[] = [
  { name: 'On the timeline', holds: onTimeline },
  { name: 'Not used', holds: (a, p) => !onTimeline(a, p) },
  { name: 'Missing files', holds: (a) => editor().missing.includes(a.id) },
];

function Bins({ current, onPick }: { current: Bin; onPick(bin: Bin): void }) {
  const row = (bin: Bin, indent: string) => (
    <button
      key={bin.name}
      aria-pressed={bin === current}
      onClick={() => onPick(bin)}
      className={`flex h-5.5 w-full items-center truncate text-left ${indent} ${bin === current ? 'bg-chrome text-bright' : 'hover:text-bright'}`}
    >
      {bin.name}
    </button>
  );
  const head = (title: string) => (
    <h3 className="flex h-7.5 items-center gap-2 px-2.5 text-ink">
      <Icon name="folder" size={16} />
      {title}
    </h3>
  );
  return (
    <nav aria-label="Bins" className="flex w-37 shrink-0 flex-col overflow-y-auto border-r border-line bg-panel">
      {head('Bins')}
      {row(MASTER, 'pl-6.5')}
      {BINS.map((b) => row(b, 'pl-10'))}
      <div className="mt-auto border-t border-raised pb-3">
        {head('Smart Bins')}
        {SMART_BINS.map((b) => row(b, 'pl-7.5'))}
      </div>
    </nav>
  );
}

/** The width of a tile, by page, to match how much room the pool has. */
const TILES: Partial<Record<Page, number>> = { edit: 90, cut: 122 };

export function MediaPool() {
  const assets = useEditor((s) => s.project.assets);
  const activeAsset = useEditor((s) => s.activeAsset);
  const [grid, setGrid] = useState(true);
  const [sort, setSort] = useState<SortKey>('added');
  const [query, setQuery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const project = useEditor((s) => s.project);
  const page = useEditor((s) => s.page);
  const [bin, setBin] = useState(MASTER);
  const [bins, setBins] = useState(page !== 'cut' && page !== 'photo');

  const shown = assets.filter((a) => bin.holds(a, project) && a.name.toLowerCase().includes((query ?? '').toLowerCase()));
  if (sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'duration') shown.sort((a, b) => b.duration - a.duration);

  const remove = () => {
    const { project } = editor();
    const asset = project.assets.find((a) => a.id === activeAsset);
    if (!asset) return;
    const used = project.tracks.some((t) => t.clips.some((c) => c.assetId === asset.id));
    if (used && !confirm(`Remove ${asset.name} and its clips from the timeline? This cannot be undone.`)) return;
    editor().set({ activeAsset: null });
    deleteAsset(asset.id);
  };
  const generate = async () => {
    setBusy(true);
    try {
      await importFiles([await (await import('../dev/testMedia')).generateTestMedia()]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className={`flex shrink-0 items-center border-b border-line ${page === 'cut' ? 'h-7.5' : 'h-6'} [&_.tool]:h-5.5 [&_.tool]:min-w-6`}>
        <Group>
          <Tool size={18} icon="sidebar" label="Bins" on={bins} onClick={() => setBins(!bins)} />
        </Group>
        <Group>
          <Tool size={18} icon="importFile" label="Import media" onClick={pickFiles} />
          <Tool size={18} icon="trash" label="Remove selected media" disabled={!activeAsset} onClick={remove} />
        </Group>
        {import.meta.env.DEV && (
          <button className="truncate px-3 text-dim hover:text-bright" disabled={busy} onClick={generate}>
            {busy ? 'Generating…' : 'Generate test media'}
          </button>
        )}
        <div className="ml-auto flex h-full">
          <Group end>
            <Tool size={18} icon="grid" label="Thumbnail view" on={grid} onClick={() => setGrid(true)} />
            <Tool size={18} icon="list" label="List view" on={!grid} onClick={() => setGrid(false)} />
          </Group>
          <Group end>
            {query !== null && (
              <input
                autoFocus
                type="search"
                aria-label="Search media"
                className="field w-32"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <Tool size={18} icon="search" label="Search" on={query !== null} onClick={() => setQuery(query === null ? '' : null)} />
          </Group>
          <Group end>
            <label className="tool relative" title="Sort">
              <Icon name="sort" size={18} />
              <select
                aria-label="Sort media"
                className="absolute inset-0 opacity-0"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                <option value="added">Order added</option>
                <option value="name">Name</option>
                <option value="duration">Longest first</option>
              </select>
            </label>
          </Group>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 bg-panel">
      {bins && <Bins current={bin} onPick={setBin} />}
      <div className="flex min-w-0 flex-1 flex-col">
      <h2 className="flex h-7.5 shrink-0 items-center border-b border-line px-2 text-bright">{bin.name}</h2>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        {assets.length ? (
          <>
            {!grid && (
              <div className={`${COLUMNS} sticky top-0 z-1 h-6 border-b border-line bg-base px-2 text-[11px] text-dim`}>
                <button className="text-left hover:text-bright" title="Sort by name" onClick={() => setSort('name')}>Name</button>
                <span>Kind</span>
                <span className={WIDE}>Frame</span>
                <button className="text-right hover:text-bright" title="Sort by length" onClick={() => setSort('duration')}>Length</button>
                <span className={`text-right ${WIDE}`}>Size</span>
              </div>
            )}
            <ul className={grid ? 'grid grid-cols-[repeat(auto-fill,var(--tile))] gap-y-1.5 px-2 py-3.5 [&>li]:px-2' : 'pb-2'} style={{ '--tile': `${TILES[page] ?? 90}px` } as CSSProperties}>
              {shown.map((a) => (
                <Item key={a.id} asset={a} grid={grid} />
              ))}
            </ul>
            {!shown.length && <p className="px-3 py-1 text-dim">{query ? 'No media matches the search' : 'This bin is empty'}</p>}
          </>
        ) : (
          <button onClick={pickFiles} className="grid h-full w-full place-content-center justify-items-center gap-2 text-dim hover:text-bright">
            <Icon name="importFile" size={26} />
            Drop media here, or click to import
          </button>
        )}
      </div>
      </div>
      </div>
    </>
  );
}

function Shelf({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <>
      <h2 className="panel-title">
        {title}
        {note && <span className="ml-auto truncate text-[11px] text-dim">{note}</span>}
      </h2>
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-x-2 gap-y-2.5 overflow-y-auto bg-panel p-2.5">
        {children}
      </div>
    </>
  );
}

/** A small picture of what the item does, with its name. */
function Tile({ name, hint, onClick, children }: { name: string; hint: string; onClick(): void; children: ReactNode }) {
  return (
    <button onClick={onClick} title={hint} className="group min-w-0 text-[11px] hover:text-bright">
      <span className="block overflow-hidden outline-1 outline-line group-hover:outline-mark">{children}</span>
      <span className="mt-1 block truncate">{name}</span>
    </button>
  );
}

/** The name of the clip that a click on a tile changes. */
function TargetNote() {
  const clip = useTarget();
  const name = useEditor((s) => findAsset(s.project, clip?.assetId)?.name);
  return clip ? `Adds to ${name ?? clip.text?.content.split('\n')[0]}` : 'No clip at the playhead';
}

const TRANSITIONS: [TransitionType | null, IconName, string][] = [
  [null, 'cut', 'Cut'],
  ['crossfade', 'dissolve', 'Crossfade'],
  ['dip', 'dip', 'Dip to Black'],
  ['wipe', 'wipe', 'Wipe'],
];

export function EditRow() {
  const ready = useEditor((s) => s.activeAsset !== null);
  const content = useEditor((s) => s.project.tracks.some((t) => t.clips.length > 0));
  return (
    <div className="flex h-10.75 shrink-0 items-center justify-between gap-2 overflow-hidden border-t border-line bg-base px-3">
      <div className="flex gap-1">
        <Tool size={20} icon="insert" label="Insert selected media at playhead" disabled={!ready} onClick={() => editActive('insert')} />
        <Tool size={20} icon="append" label="Append selected media" disabled={!ready} onClick={() => editActive('append')} />
        <Tool size={20} icon="top" label="Place selected media on top" disabled={!ready} onClick={() => editActive('top')} />
      </div>
      <div className="flex gap-1">
        {TRANSITIONS.map(([type, icon, name]) => (
          <Tool key={name} size={20} icon={icon} label={name} disabled={!content} onClick={() => setTransition(type)} />
        ))}
      </div>
    </div>
  );
}

function maskTarget() {
  const { project, selection, playhead, set } = editor();
  const clip = targetClip(project, selection, playhead);
  if (!clip?.assetId) {
    set({ notice: 'Select a video or picture clip, or move the playhead over one, to mask it.' });
    return;
  }
  set({ side: 'inspector' });
  startMask(clip);
}

/** One-click effects for the selected clip. */
export function EffectsShelf() {
  return (
    <Shelf title="Effects" note={<TargetNote />}>
      <Tile name="Smart Mask" hint="Cut out or treat one person or object" onClick={maskTarget}>
        <MaskArt />
      </Tile>
      {(Object.keys(EFFECTS) as EffectType[]).map((type) => (
        <Tile key={type} name={EFFECTS[type].name} hint={`Add ${EFFECTS[type].name}`} onClick={() => addEffect(type)}>
          <EffectArt type={type} />
        </Tile>
      ))}
    </Shelf>
  );
}

/** Every clip on the timeline in order, to find one and go to it. */
function EditIndex() {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const { fps } = project.settings;
  const rows = project.tracks
    .flatMap((track) => track.clips.map((clip) => ({ track, clip })))
    .sort((a, b) => a.clip.start - b.clip.start);
  const cols = 'grid grid-cols-[28px_minmax(0,1fr)_64px_84px_84px] items-center gap-2 px-2';
  return (
    <>
      <h2 className="panel-title">Index</h2>
      <div className={`${cols} h-6 shrink-0 border-b border-line bg-base text-[11px] text-dim`}>
        <span>#</span><span>Name</span><span>Track</span><span>Record In</span><span>Record Out</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-panel">
        {rows.map(({ track, clip }, i) => (
          <button
            key={clip.id}
            aria-pressed={selection.includes(clip.id)}
            className={`${cols} h-6 w-full text-left text-[11px] tabular-nums ${selection.includes(clip.id) ? 'bg-raised text-bright' : 'hover:bg-raised/40'}`}
            onClick={() => {
              player.seek(clip.start);
              editor().select([clip.id]);
            }}
          >
            <span className="text-dim">{i + 1}</span>
            <span className="truncate">{findAsset(project, clip.assetId)?.name ?? clip.text?.content.split('\n')[0]}</span>
            <span className="truncate text-dim">{track.name}</span>
            <span>{timecode(clip.start, fps)}</span>
            <span>{timecode(clipEnd(clip), fps)}</span>
          </button>
        ))}
        {!rows.length && <p className="p-3 text-dim">No clips on the timeline</p>}
      </div>
    </>
  );
}

const TOOLBOX = [
  ['transitions', 'Transitions'],
  ['titles', 'Titles'],
  ['effects', 'Effects'],
] as const;

export function Browser() {
  const browser = useEditor((s) => s.browser);
  // These pages have the same tools above their timeline.
  const tools = useEditor((s) => s.page === 'cut');
  // Other pages open titles and transitions with their own buttons.
  const toolbox = useEditor((s) => s.page === 'edit') && TOOLBOX.some(([id]) => id === browser);
  return (
    <section aria-label="Browser" className="flex min-h-0 min-w-0 flex-col bg-base">
      <div className="flex min-h-0 flex-1">
        {toolbox && (
          <nav aria-label="Toolbox" className="flex w-27 shrink-0 flex-col border-r border-line bg-panel">
            <h2 className="panel-title">Toolbox</h2>
            {TOOLBOX.map(([id, name]) => (
              <button
                key={id}
                aria-pressed={browser === id}
                className={`h-6 truncate px-3 text-left ${browser === id ? 'bg-chrome text-bright' : 'hover:text-bright'}`}
                onClick={() => editor().set({ browser: id })}
              >
                {name}
              </button>
            ))}
          </nav>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {browser === 'media' && <MediaPool />}
          {browser === 'transitions' && (
            <Shelf title="Transitions">
              {TRANSITIONS.map(([type, , name]) => (
                <Tile key={name} name={name} hint={type ? `Start the clip with ${name}` : 'Remove the transition'} onClick={() => setTransition(type)}>
                  <TransitionArt type={type} />
                </Tile>
              ))}
            </Shelf>
          )}
          {browser === 'effects' && <EffectsShelf />}
          {browser === 'index' && <EditIndex />}
          {browser === 'titles' && <TitleShelf />}
        </div>
      </div>
      {tools && <EditRow />}
    </section>
  );
}
