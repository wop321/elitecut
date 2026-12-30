import { useEffect, useReducer, useRef, useState } from 'react';
import { ASSET_MIME, addAsset, addEffect, addTitle, editActive, setTransition } from '../app/actions';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import { EFFECTS } from '../model/look';
import type { Asset, EffectType, TextStyle, TransitionType } from '../model/types';
import { deleteAsset, importFiles } from '../state/media';
import { editor, useEditor } from '../state/store';
import { Group, Tool } from './controls';
import { clock } from './format';
import { Icon, type IconName } from './Icon';
import { pickFiles } from './MenuBar';

export function Thumb({ asset }: { asset: Asset }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onVisuals(redraw), []);
  useEffect(() => {
    const image = getVisuals(asset.id)?.thumbs[0];
    const canvas = ref.current;
    if (!image || !canvas) return;
    const { width, height } = canvas;
    const scale = Math.min(width / asset.width, height / asset.height);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    const w = asset.width * scale;
    const h = asset.height * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }, [asset, version]);
  if (asset.kind === 'audio') {
    return (
      <span className="grid aspect-video w-full place-items-center bg-[#2f5f4b] text-[#8fd3b2]">
        <Icon name="speaker" size={26} />
      </span>
    );
  }
  return <canvas ref={ref} width={256} height={144} className="block aspect-video w-full bg-black" />;
}

type SortKey = 'added' | 'name' | 'duration';

function Item({ asset, grid }: { asset: Asset; grid: boolean }) {
  const active = useEditor((s) => s.activeAsset === asset.id);
  const missing = useEditor((s) => s.missing.includes(asset.id));
  const details = missing
    ? 'File missing'
    : [asset.duration && clock(asset.duration / 1e6), asset.width && `${asset.width}×${asset.height}`]
        .filter(Boolean)
        .join(', ');
  return (
    <li>
      <button
        draggable
        aria-pressed={active}
        title={`${asset.name}\n${details}`}
        onClick={() => editor().set({ activeAsset: asset.id })}
        onDoubleClick={() => addAsset(asset)}
        onDragStart={(e) => {
          e.dataTransfer.setData(ASSET_MIME, asset.id);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        className={`w-full rounded-sm p-1 ${grid ? '' : 'flex items-center gap-3 text-left'} ${
          active ? 'bg-raised text-bright ring-1 ring-mark' : 'hover:bg-raised/50'
        }`}
      >
        <span className={grid ? 'block' : 'w-14 shrink-0'}>
          <Thumb asset={asset} />
        </span>
        <span className="mt-1 block min-w-0 flex-1 truncate">{asset.name}</span>
        {(!grid || missing) && (
          <span className={`text-xs tabular-nums ${missing ? 'text-alert' : 'text-dim'}`}>{details}</span>
        )}
      </button>
    </li>
  );
}

export function MediaPool() {
  const assets = useEditor((s) => s.project.assets);
  const activeAsset = useEditor((s) => s.activeAsset);
  const [grid, setGrid] = useState(true);
  const [sort, setSort] = useState<SortKey>('added');
  const [query, setQuery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shown = assets.filter((a) => a.name.toLowerCase().includes((query ?? '').toLowerCase()));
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
      <div className="flex h-8.5 shrink-0 items-center border-b border-line">
        <Group>
          <Tool icon="importFile" label="Import media" onClick={pickFiles} />
          <Tool icon="trash" label="Remove selected media" disabled={!activeAsset} onClick={remove} />
        </Group>
        {import.meta.env.DEV && (
          <button className="px-3 text-dim hover:text-bright" disabled={busy} onClick={generate}>
            {busy ? 'Generating…' : 'Generate test media'}
          </button>
        )}
        <div className="ml-auto flex h-full">
          <Group end>
            <Tool icon="grid" label="Thumbnail view" on={grid} onClick={() => setGrid(true)} />
            <Tool icon="list" label="List view" on={!grid} onClick={() => setGrid(false)} />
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
            <Tool icon="search" label="Search" on={query !== null} onClick={() => setQuery(query === null ? '' : null)} />
          </Group>
          <Group end>
            <label className="tool relative" title="Sort">
              <Icon name="sort" />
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
      <h2 className="flex h-8 shrink-0 items-center border-b border-line px-3.5 text-bright">Master</h2>
      <div className="min-h-0 flex-1 overflow-y-auto bg-panel">
        {assets.length ? (
          <ul className={grid ? 'grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-2 p-2.5' : 'p-1.5'}>
            {shown.map((a) => (
              <Item key={a.id} asset={a} grid={grid} />
            ))}
          </ul>
        ) : (
          <button onClick={pickFiles} className="grid h-full w-full place-content-center gap-3 text-center">
            <span className="text-[clamp(20px,2vw,30px)] font-light text-[#7c7c86]">No clips in media pool</span>
            <span className="text-[#8d8d95]">Drop files here, or click to choose them</span>
          </button>
        )}
      </div>
    </>
  );
}

function Shelf({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h2 className="flex h-8.5 shrink-0 items-center border-b border-line px-3.5 text-bright">{title}</h2>
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3 overflow-y-auto bg-panel p-3">
        {children}
      </div>
    </>
  );
}

const TRANSITIONS: [TransitionType | null, IconName, string][] = [
  [null, 'cut', 'Cut'],
  ['crossfade', 'dissolve', 'Crossfade'],
  ['dip', 'dip', 'Dip to Black'],
  ['wipe', 'wipe', 'Wipe'],
];

const TITLES: [string, Partial<TextStyle>, { x: number; y: number }][] = [
  ['Title', {}, { x: 0, y: 0 }],
  ['Subtitle', { content: 'Your subtitle', size: 0.055, weight: 400 }, { x: 0, y: 0.38 }],
  ['Lower Third', { content: 'Name\nRole', size: 0.05, align: 'left', background: '#17171a' }, { x: -0.32, y: 0.33 }],
  ['Headline', { content: 'HEADLINE', size: 0.2, font: 'Impact, "Arial Narrow Bold", sans-serif', weight: 400 }, { x: 0, y: 0 }],
  ['Typewriter', { content: 'Some words', size: 0.07, font: 'Consolas, monospace', weight: 400 }, { x: 0, y: 0 }],
];

function TitleCard({ name, style, at }: { name: string; style: Partial<TextStyle>; at: { x: number; y: number } }) {
  return (
    <button onClick={() => addTitle(style, at)} className="group text-center hover:text-bright" title={`Add ${name} at the playhead`}>
      <span className="relative block aspect-video overflow-hidden bg-black text-white [container-type:size] group-hover:ring-1 group-hover:ring-dim">
        <span
          className="absolute -translate-x-1/2 -translate-y-1/2 leading-tight whitespace-pre"
          style={{
            left: `${50 + at.x * 100}%`,
            top: `${50 + at.y * 100}%`,
            fontFamily: style.font,
            fontWeight: style.weight ?? 700,
            fontSize: `${(style.size ?? 0.1) * 130}cqh`,
            textAlign: style.align ?? 'center',
            background: style.background ?? undefined,
          }}
        >
          {style.content ?? 'Your title'}
        </span>
      </span>
      <span className="mt-1 block">{name}</span>
    </button>
  );
}

export function EditRow() {
  const ready = useEditor((s) => s.activeAsset !== null);
  const content = useEditor((s) => s.project.tracks.some((t) => t.clips.length > 0));
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 overflow-hidden border-t border-line bg-base px-3">
      <div className="flex gap-3">
        <Tool size={24} icon="insert" label="Insert selected media at playhead" disabled={!ready} onClick={() => editActive('insert')} />
        <Tool size={24} icon="append" label="Append selected media" disabled={!ready} onClick={() => editActive('append')} />
        <Tool size={24} icon="top" label="Place selected media on top" disabled={!ready} onClick={() => editActive('top')} />
      </div>
      <div className="flex gap-3">
        {TRANSITIONS.map(([type, icon, name]) => (
          <Tool key={name} size={24} icon={icon} label={name} disabled={!content} onClick={() => setTransition(type)} />
        ))}
      </div>
    </div>
  );
}

/** One-click effects for the selected clip. */
export function EffectsShelf() {
  return (
    <Shelf title="Effects">
      {(Object.keys(EFFECTS) as EffectType[]).map((type) => (
        <button
          key={type}
          onClick={() => addEffect(type)}
          title={`Add ${EFFECTS[type].name} to the selected clip`}
          className="flex h-10 items-center gap-2 rounded-sm bg-well px-3 hover:bg-raised hover:text-bright"
        >
          <Icon name="effects" size={16} />
          {EFFECTS[type].name}
        </button>
      ))}
    </Shelf>
  );
}

export function Browser() {
  const browser = useEditor((s) => s.browser);
  return (
    <section aria-label="Browser" className="flex min-h-0 min-w-0 flex-col bg-base">
      {browser === 'media' && <MediaPool />}
      {browser === 'transitions' && (
        <Shelf title="Transitions">
          {TRANSITIONS.map(([type, icon, name]) => (
            <button key={name} onClick={() => setTransition(type)} className="group text-center hover:text-bright">
              <span className="grid aspect-video place-items-center bg-well group-hover:ring-1 group-hover:ring-dim">
                <Icon name={icon} size={40} />
              </span>
              <span className="mt-1 block">{name}</span>
            </button>
          ))}
        </Shelf>
      )}
      {browser === 'effects' && <EffectsShelf />}
      {browser === 'titles' && (
        <Shelf title="Titles">
          {TITLES.map(([name, style, at]) => (
            <TitleCard key={name} {...{ name, style, at }} />
          ))}
        </Shelf>
      )}
      <EditRow />
    </section>
  );
}
