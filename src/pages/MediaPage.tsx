import { useState } from 'react';
import { useEditor } from '../state/store';
import { MediaPool } from '../ui/Browser';
import { Split } from '../ui/controls';
import { MediaStorage } from '../ui/MediaStorage';
import { Metadata } from '../ui/Metadata';
import { MeterBridge } from '../ui/MixerBridge';
import { Preview } from '../ui/Preview';
import { SourceViewer, Waveform, useActiveAsset } from '../ui/SourceViewer';

const TABS = ['Meters', 'Waveform'] as const;

function AudioPanel() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Meters');
  const asset = useActiveAsset();
  return (
    <section aria-label="Audio" className="flex min-h-0 min-w-0 flex-col bg-panel">
      <h2 className="panel-title">Audio</h2>
      <div role="tablist" aria-label="Audio view" className="flex h-7.5 shrink-0 justify-center gap-3 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`border-b-2 px-2 ${tab === t ? 'border-mark text-bright' : 'border-transparent text-dim hover:text-bright'}`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Meters' ? (
        <MeterBridge plain />
      ) : asset?.hasAudio || asset?.kind === 'audio' ? (
        <div className="min-h-0 flex-1 p-2.5"><Waveform asset={asset} at={0} /></div>
      ) : (
        <p className="nothing">No sound selected</p>
      )}
    </section>
  );
}

export function MediaPage() {
  const hidden = useEditor((s) => s.hidden);
  const source = useEditor((s) => s.viewer === 'source');
  const audio = !hidden.includes('media.audio');
  const metadata = !hidden.includes('media.metadata');
  const row = (side: boolean) => ({ gridTemplateColumns: side ? 'minmax(0,1fr) minmax(260px,27.3%)' : 'minmax(0,1fr)' });
  return (
    <Split name="media" start={50}>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={row(audio)}>
        <div className={`grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)] gap-px ${hidden.includes('media.storage') ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-2'}`}>
          {!hidden.includes('media.storage') && <MediaStorage />}
          {source ? <SourceViewer /> : <Preview kind="media" />}
        </div>
        {audio && <AudioPanel />}
      </div>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={row(metadata)}>
        <section aria-label="Media pool" className="flex min-h-0 min-w-0 flex-col bg-base">
          <MediaPool />
        </section>
        {metadata && <Metadata />}
      </div>
    </Split>
  );
}
