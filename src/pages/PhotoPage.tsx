import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CanvasCompositor } from '../engine/compositor';
import { imageFrame } from '../engine/frames';
import { player } from '../engine/player';
import { isNeutral, neutralGrade } from '../model/look';
import type { Asset, Clip, Grade } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Browser } from '../ui/Browser';
import { GradeActions, GradedBadge } from '../ui/ColorGallery';
import { Shot, useAssetPicture } from '../ui/ColorThumbs';
import { GradePanel, type OnPicture } from '../ui/ColorTools';
import { pickFiles } from '../ui/MenuBar';

const IDENTITY = { x: 0, y: 0, scale: 1, opacity: 1 };
/** Larger photos are edited at this size, which every graphics chip supports. */
const MAX_SIZE = 4096;

/** Lets the scopes read the photo straight after it is drawn. */
const readers = new Set<(canvas: HTMLCanvasElement) => void>();
let redraw = () => {};
const onPhoto: OnPicture = (fn) => {
  readers.add(fn);
  redraw();
  return () => void readers.delete(fn);
};

const SAVE = 'btn';

function Photo({ asset, compare, tools }: { asset: Asset; compare: boolean; tools: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [compositor, setCompositor] = useState<CanvasCompositor | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full object-contain';
    host.current!.append(canvas);
    const c = new CanvasCompositor(canvas);
    setCompositor(c);
    return () => {
      redraw = () => {};
      canvas.remove();
      // Browsers allow few GPU contexts, so do not wait for garbage collection.
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);

  useEffect(() => {
    if (!compositor) return;
    let stale = false;
    imageFrame(player.pool, asset.id).then(
      (frame) => {
        if (stale) return;
        const scale = Math.min(1, MAX_SIZE / Math.max(frame.width, frame.height));
        compositor.resize(Math.round(frame.width * scale), Math.round(frame.height * scale));
        compositor.bypass = compare;
        const clip: Clip = { id: asset.id, assetId: asset.id, start: 0, inPoint: 0, outPoint: 1, volume: 1, transform: IDENTITY, grade: asset.grade };
        const layer = { clip, asset, sourceTime: 0, transform: IDENTITY, opacity: 1, brightness: 1, wipe: 1 };
        draw.current = redraw = () => {
          compositor.draw([{ layer, frame }]);
          for (const fn of readers) fn(compositor.canvas as HTMLCanvasElement);
        };
        redraw();
        setFailed(false);
      },
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [compositor, asset, compare]);
  const draw = useRef(() => {});

  const save = (type: 'image/jpeg' | 'image/png') => {
    if (!compositor) return;
    const canvas = compositor.canvas as HTMLCanvasElement;
    draw.current(); // the canvas can only be read straight after drawing
    canvas.toBlob(
      (blob) => {
        if (!blob) return editor().set({ notice: 'Could not save this photo.' });
        const href = URL.createObjectURL(blob);
        const name = `${asset.name.replace(/\.[^.]+$/, '')}-edited.${type === 'image/png' ? 'png' : 'jpg'}`;
        Object.assign(document.createElement('a'), { href, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
      },
      type,
      0.94,
    );
  };

  return (
    <>
      <div className="panel-title">
        <h2 className="flex-1 truncate text-center">{asset.name}</h2>
        <span className="shrink-0 text-[11px] text-dim tabular-nums">{asset.width} × {asset.height}</span>
      </div>
      <div className="flex min-h-0 flex-1 bg-well p-3">
        <div ref={host} className="relative min-w-0 flex-1">
          {failed && <p className="absolute inset-0 z-10 grid place-items-center text-alert">This photo cannot be opened.</p>}
          {compare && !failed && <span className="absolute top-0 left-0 z-10 bg-black/75 px-1.5 text-[11px] text-bright">Original</span>}
        </div>
      </div>
      <div className="flex h-10.75 shrink-0 items-center justify-end gap-2 border-t border-line bg-base px-3">
        <span className="mr-auto">{tools}</span>
        <button className={SAVE} onClick={() => save('image/png')}>Save PNG</button>
        <button className={SAVE} onClick={() => save('image/jpeg')}>Save JPEG</button>
      </div>
    </>
  );
}

function AlbumItem({ asset, current }: { asset: Asset; current: boolean }) {
  const picture = useAssetPicture(asset);
  return (
    <li className="w-25.5 shrink-0">
      <button
        aria-pressed={current}
        title={asset.name}
        onClick={() => editor().set({ activeAsset: asset.id })}
        className={`block w-full ${current ? 'text-bright' : 'text-dim hover:text-bright'}`}
      >
        <span className={`relative block overflow-hidden rounded-[3px] border-2 ${current ? 'border-mark' : 'border-transparent'}`}>
          <Shot picture={picture} grade={asset.grade} />
          {!isNeutral(asset.grade) && <GradedBadge />}
        </span>
        <span className="block h-4.5 truncate px-1 text-left text-[11px] leading-4.5">{asset.name}</span>
      </button>
    </li>
  );
}

export function PhotoPage() {
  const assets = useEditor((s) => s.project.assets);
  const active = useEditor((s) => s.activeAsset);
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const album = useEditor((s) => !s.hidden.includes('photo.album'));
  const [compare, setCompare] = useState(false);
  const photos = assets.filter((a) => a.kind === 'image');
  const photo = photos.find((a) => a.id === active) ?? photos[0];
  const picture = useAssetPicture(photo);
  const [neutral] = useState(neutralGrade);
  const grade = photo?.grade ?? neutral;
  const edit = (patch: Partial<Grade>) => (p: ReturnType<typeof editor>['project']) => ({
    ...p,
    assets: p.assets.map((a) =>
      a.id === photo?.id ? { ...a, grade: { ...(a.grade ?? neutralGrade()), ...patch } } : a,
    ),
  });

  const inspector = side === 'inspector';
  return (
    <div className="flex h-full min-h-0 flex-col gap-px bg-line">
      <div
        className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-px"
        style={{ gridTemplateColumns: [browser && '28.4%', 'minmax(0,1fr)', inspector && 'minmax(280px,27.3%)'].filter(Boolean).join(' ') }}
      >
        {browser && <Browser />}
        <section aria-label="Photo" className="flex min-h-0 min-w-0 flex-col bg-base">
          {photo ? (
            <Photo
              asset={photo}
              compare={compare}
              tools={
                <button aria-pressed={compare} onClick={() => setCompare(!compare)} className={`btn ${compare ? 'border-mark! text-bright' : ''}`}>
                  Show original
                </button>
              }
            />
          ) : (
            <>
              <h2 className="panel-title" />
              <div className="flex-1 bg-well" />
              <div className="h-10.75 border-t border-line" />
            </>
          )}
        </section>
        {inspector && (
          <aside aria-label="Adjustments" className="flex min-h-0 min-w-0 flex-col bg-panel">
            <div className="panel-title pr-1.5">
              <h2>Inspector</h2>
              <GradeActions grade={grade} edit={edit} disabled={!photo} />
            </div>
            {photo ? (
              <div className="min-h-0 flex-1 overflow-y-auto"><GradePanel grade={grade} edit={edit} picture={picture} source={onPhoto} /></div>
            ) : (
              <p className="nothing">Nothing to inspect</p>
            )}
          </aside>
        )}
      </div>
      {album && (photos.length ? (
        <ul aria-label="Album" className="flex h-26.5 shrink-0 gap-1.5 overflow-x-auto overflow-y-hidden bg-panel px-2 pt-3">
          {photos.map((a) => (
            <AlbumItem key={a.id} asset={a} current={a.id === photo?.id} />
          ))}
        </ul>
      ) : (
        <button className="grid h-26.5 shrink-0 place-content-center gap-1.5 bg-panel text-[#6d6e74] hover:text-ink" onClick={pickFiles}>
          <span className="text-[26px] leading-none">Create an Album</span>
          <span>Import photos to start editing</span>
        </button>
      ))}
    </div>
  );
}
