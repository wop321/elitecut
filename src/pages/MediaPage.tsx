import type { Asset } from '../model/types';
import { useEditor } from '../state/store';
import { EditRow, MediaPool } from '../ui/Browser';
import { clock } from '../ui/format';
import { SourceViewer, useActiveAsset } from '../ui/SourceViewer';

function Details({ asset }: { asset: Asset }) {
  const uses = useEditor((s) =>
    s.project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.assetId === asset.id).length, 0),
  );
  const rows: [string, string | false][] = [
    ['Name', asset.name],
    ['Kind', { video: 'Video', audio: 'Audio', image: 'Image' }[asset.kind]],
    ['Format', asset.name.split('.').pop()!.toUpperCase()],
    ['Size', `${(asset.size / 1e6).toFixed(1)} MB`],
    ['Frame size', !!asset.width && `${asset.width}×${asset.height}`],
    ['Length', !!asset.duration && clock(asset.duration / 1e6)],
    ['Sound', asset.kind === 'video' && (asset.hasAudio ? 'Yes' : 'No')],
    ['On timeline', uses === 1 ? '1 clip' : `${uses} clips`],
  ];
  return (
    <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-y-2 p-3.5">
      {rows.map(([label, value]) =>
        value ? (
          <div key={label} className="contents">
            <dt className="text-dim">{label}</dt>
            <dd className="break-words text-bright select-text">{value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

export function MediaPage() {
  const asset = useActiveAsset();
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,55fr)_minmax(0,45fr)] gap-px bg-line">
      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_clamp(220px,24vw,340px)] gap-px">
        <SourceViewer />
        <aside aria-label="Metadata" className="min-h-0 overflow-y-auto bg-panel">
          <h2 className="flex h-8.5 items-center border-b border-line bg-base px-3.5 text-bright">Metadata</h2>
          {asset ? <Details asset={asset} /> : <p className="p-4 text-center">Nothing selected</p>}
        </aside>
      </div>
      <section aria-label="Media pool" className="flex min-h-0 flex-col bg-base">
        <MediaPool />
        <EditRow />
      </section>
    </div>
  );
}
