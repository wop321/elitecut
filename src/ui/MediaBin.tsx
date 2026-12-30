import { useEffect, useReducer, useRef, useState } from 'react';
import { addAsset } from '../app/actions';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import type { Asset } from '../model/types';
import { deleteAsset, importFiles } from '../state/media';
import { useEditor } from '../state/store';
import { clock } from './format';
import { Icon } from './Icon';

export const ASSET_MIME = 'application/x-elitecut-asset';

function Thumb({ asset }: { asset: Asset }) {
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
  return <canvas ref={ref} width={128} height={72} className="h-9 w-16 shrink-0 rounded-sm bg-black" />;
}

function AssetRow({ asset, missing }: { asset: Asset; missing: boolean }) {
  const inUse = useEditor((s) => s.project.tracks.some((t) => t.clips.some((c) => c.assetId === asset.id)));
  const remove = () => {
    if (!inUse || confirm(`Remove ${asset.name} and its clips from the timeline? This cannot be undone.`)) {
      deleteAsset(asset.id);
    }
  };
  return (
    <li
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ASSET_MIME, asset.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDoubleClick={() => addAsset(asset)}
      className="group flex cursor-grab items-center gap-2 rounded-md p-1.5 hover:bg-raised"
    >
      {asset.kind === 'audio' ? (
        <span className="grid h-9 w-16 shrink-0 place-items-center rounded-sm bg-[#2f5f4b]">
          <Icon name="sound" />
        </span>
      ) : (
        <Thumb asset={asset} />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate" title={asset.name}>{asset.name}</div>
        <div className={`truncate text-xs tabular-nums ${missing ? 'text-alert' : 'text-dim'}`}>
          {missing
            ? 'File missing'
            : [asset.duration && clock(asset.duration / 1e6), asset.width && `${asset.width}×${asset.height}`]
                .filter(Boolean)
                .join(', ')}
        </div>
      </div>
      <div className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <button className="btn h-6 px-1" onClick={() => addAsset(asset)} title="Add at playhead" aria-label={`Add ${asset.name} at playhead`}>
          <Icon name="plus" />
        </button>
        <button className="btn h-6 px-1" onClick={remove} title="Remove" aria-label={`Remove ${asset.name}`}>
          <Icon name="close" />
        </button>
      </div>
    </li>
  );
}

export function MediaBin() {
  const assets = useEditor((s) => s.project.assets);
  const missing = useEditor((s) => s.missing);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const load = async (get: () => File[] | Promise<File[]>) => {
    setBusy(true);
    try {
      await importFiles(await get());
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Media" className="flex min-h-0 flex-col border-r border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2">
        <h2 className="font-semibold">Media</h2>
        <button className="btn bg-raised" disabled={busy} onClick={() => input.current!.click()}>
          {busy ? 'Importing…' : 'Import'}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept="video/*,audio/*,image/*,.mkv,.mov"
          onChange={(e) => {
            const files = [...e.target.files!];
            e.target.value = '';
            void load(() => files);
          }}
        />
      </div>
      {assets.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {assets.map((a) => (
            <AssetRow key={a.id} asset={a} missing={missing.includes(a.id)} />
          ))}
        </ul>
      ) : (
        <p className="flex-1 px-3 py-2 text-dim">
          Drop video, audio or images anywhere in this window. Files stay on this computer.
        </p>
      )}
      {import.meta.env.DEV && (
        <button
          className="btn m-2 text-dim"
          disabled={busy}
          onClick={() => load(async () => [await (await import('../dev/testMedia')).generateTestMedia()])}
        >
          Generate test media
        </button>
      )}
    </section>
  );
}
