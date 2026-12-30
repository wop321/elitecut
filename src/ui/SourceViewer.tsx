import { useEffect, useRef, useState } from 'react';
import { player } from '../engine/player';
import { quantize } from '../model/ops';
import type { Asset } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { timecode } from './format';

export const useActiveAsset = () =>
  useEditor((s) => s.project.assets.find((a) => a.id === s.activeAsset));

function Clip({ asset }: { asset: Asset }) {
  const media = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string>();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const range = useEditor((s) => (s.sourceRange?.assetId === asset.id ? s.sourceRange : null));
  const fps = useEditor((s) => s.project.settings.fps);
  const missing = useEditor((s) => s.missing.includes(asset.id));
  const still = asset.kind === 'image';
  const length = asset.duration;

  useEffect(() => {
    const file = player.pool.file(asset.id);
    if (!file) return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset.id, missing]);

  // timeupdate only fires a few times a second, so follow each frame while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      if (media.current) setTime(media.current.currentTime * 1e6);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = (t: number) => {
    const at = Math.max(0, Math.min(length, t));
    setTime(at);
    if (media.current) media.current.currentTime = at / 1e6;
  };
  const mark = (edge: 'in' | 'out') => {
    const t = quantize(time, fps);
    const from = range?.in ?? 0;
    const to = range?.out ?? length;
    const next = edge === 'in' ? { in: t, out: to > t ? to : length } : { in: from < t ? from : 0, out: t };
    if (next.out > next.in) editor().set({ sourceRange: { assetId: asset.id, ...next } });
  };

  return (
    <>
      <div className="grid min-h-0 flex-1 place-items-center bg-[#19191b]">
        {missing ? (
          <p className="text-alert">File missing. Import it again to relink it.</p>
        ) : failed ? (
          <p className="p-4 text-center">This format cannot be previewed here, but it works on the timeline.</p>
        ) : still ? (
          url && <img src={url} alt={asset.name} className="h-full max-h-full min-h-0 w-full object-contain" />
        ) : (
          url && (
            <video
              ref={media}
              src={url}
              className={`h-full min-h-0 w-full ${asset.kind === 'audio' ? 'hidden' : ''}`}
              onPlay={() => {
                player.pause();
                setPlaying(true);
              }}
              onPause={() => setPlaying(false)}
              onError={() => setFailed(true)}
            />
          )
        )}
      </div>
      {!still && (
        <div className="shrink-0 border-t border-line px-3 pt-1.5">
          <div className="relative">
            {range && (
              <div
                className="absolute top-0 h-1 bg-[#4a90e2]"
                style={{ left: `${(range.in / length) * 100}%`, width: `${((range.out - range.in) / length) * 100}%` }}
              />
            )}
            <input
              type="range"
              aria-label="Position in clip"
              className="w-full"
              min={0}
              max={length}
              step={1e6 / fps}
              value={time}
              onChange={(e) => seek(e.target.valueAsNumber)}
            />
          </div>
        </div>
      )}
      <div className="flex h-10 shrink-0 items-center justify-between px-3">
        <span className="tabular-nums">{!still && timecode(time, fps)}</span>
        {!still && (
          <div className="flex">
            <Tool icon="markIn" label="Set clip in point" onClick={() => mark('in')} />
            <Tool icon="stepBack" label="Clip back one frame" onClick={() => seek(time - 1e6 / fps)} />
            <Tool
              icon={playing ? 'pause' : 'play'}
              label={playing ? 'Pause clip' : 'Play clip'}
              disabled={failed || missing}
              onClick={() => (playing ? media.current?.pause() : void media.current?.play())}
            />
            <Tool icon="stepForward" label="Clip forward one frame" onClick={() => seek(time + 1e6 / fps)} />
            <Tool icon="markOut" label="Set clip out point" onClick={() => mark('out')} />
            <Tool icon="close" label="Clear clip in and out" disabled={!range} onClick={() => editor().set({ sourceRange: null })} />
          </div>
        )}
        <span className="tabular-nums">{!still && timecode(range ? range.out - range.in : length, fps)}</span>
      </div>
    </>
  );
}

/** Plays media from the pool and picks the part to use. */
export function SourceViewer() {
  const asset = useActiveAsset();
  return (
    <section aria-label="Source viewer" className="flex min-h-0 min-w-0 flex-col bg-base">
      <h2 className="flex h-8.5 shrink-0 items-center border-b border-line px-3.5 text-bright">
        <span className="truncate">{asset?.name ?? 'Source'}</span>
      </h2>
      {asset ? (
        <Clip key={asset.id} asset={asset} />
      ) : (
        <p className="grid flex-1 place-items-center bg-[#19191b] p-4 text-center">Select media in the pool to view it</p>
      )}
    </section>
  );
}
