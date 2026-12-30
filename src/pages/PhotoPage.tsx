import { useEffect, useRef, useState } from 'react';
import { Compositor } from '../engine/compositor';
import { imageFrame } from '../engine/frames';
import { player } from '../engine/player';
import { neutralGrade } from '../model/look';
import type { Asset, Clip, Grade } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Thumb } from '../ui/Browser';
import { GradePanel } from '../ui/ColorTools';
import { pickFiles } from '../ui/MenuBar';

const IDENTITY = { x: 0, y: 0, scale: 1, opacity: 1 };
/** Larger photos are edited at this size, which every graphics chip supports. */
const MAX_SIZE = 4096;

function Photo({ asset, compare }: { asset: Asset; compare: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [compositor, setCompositor] = useState<Compositor | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full object-contain';
    host.current!.append(canvas);
    const c = new Compositor(canvas);
    setCompositor(c);
    return () => {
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
        compositor.draw([{ layer, frame }]);
        draw.current = () => compositor.draw([{ layer, frame }]);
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
      <div ref={host} className="relative min-h-0 flex-1 bg-[#19191b]">
        {failed && <p className="absolute inset-0 z-10 grid place-items-center text-alert">This photo cannot be opened.</p>}
      </div>
      <div className="flex h-12 shrink-0 items-center justify-end gap-2 border-t border-line px-3">
        <span className="mr-auto truncate">{asset.name}</span>
        <button className="btn" onClick={() => save('image/png')}>Save PNG</button>
        <button className="btn" onClick={() => save('image/jpeg')}>Save JPEG</button>
      </div>
    </>
  );
}

export function PhotoPage() {
  const assets = useEditor((s) => s.project.assets);
  const active = useEditor((s) => s.activeAsset);
  const [compare, setCompare] = useState(false);
  const photos = assets.filter((a) => a.kind === 'image');
  const photo = photos.find((a) => a.id === active) ?? photos[0];
  const edit = (patch: Partial<Grade>) => (p: ReturnType<typeof editor>['project']) => ({
    ...p,
    assets: p.assets.map((a) =>
      a.id === photo?.id ? { ...a, grade: { ...(a.grade ?? neutralGrade()), ...patch } } : a,
    ),
  });

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_clamp(260px,26vw,360px)] gap-px bg-line">
      <section aria-label="Photo" className="flex min-h-0 min-w-0 flex-col bg-base">
        <div className="flex h-8.5 shrink-0 items-center justify-between border-b border-line px-3.5">
          <h2 className="text-bright">Photos</h2>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
            Show original
          </label>
        </div>
        {photo ? (
          <Photo asset={photo} compare={compare} />
        ) : (
          <button onClick={pickFiles} className="grid flex-1 place-content-center gap-2 bg-[#19191b] text-center">
            <span className="text-2xl font-light text-[#7c7c86]">No photos yet</span>
            <span>Import images, or use Grab Still in the viewer</span>
          </button>
        )}
        <ul aria-label="Album" className="flex h-24 shrink-0 gap-2 overflow-x-auto border-t border-line bg-panel p-2">
          {photos.map((a) => (
            <li key={a.id} className="w-30 shrink-0">
              <button
                aria-pressed={a.id === photo?.id}
                title={a.name}
                onClick={() => editor().set({ activeAsset: a.id })}
                className={`w-full p-0.5 ${a.id === photo?.id ? 'ring-1 ring-mark' : ''}`}
              >
                <Thumb asset={a} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <aside aria-label="Adjustments" className="min-h-0 overflow-y-auto bg-panel">
        {photo && <GradePanel grade={photo.grade ?? neutralGrade()} edit={edit} />}
      </aside>
    </div>
  );
}
