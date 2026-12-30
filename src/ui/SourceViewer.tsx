import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import { player } from '../engine/player';
import { quantize } from '../model/ops';
import type { Asset } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { timecode } from './format';
import { ViewerModes } from './Preview';

export const useActiveAsset = () =>
  useEditor((s) => s.project.assets.find((a) => a.id === s.activeAsset));

/** The sound of an audio file, drawn across the viewer. */
export function Waveform({ asset, at }: { asset: Asset; at: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const peaks = getVisuals(asset.id)?.peaks;
      if (!width || !peaks) return;
      const ratio = devicePixelRatio;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      const ctx = canvas.getContext('2d')!;
      ctx.scale(ratio, ratio);
      ctx.fillStyle = '#5f9f80';
      for (let x = 0; x < width; x++) {
        const from = Math.floor((x / width) * peaks.length);
        const to = Math.max(from + 1, Math.floor(((x + 1) / width) * peaks.length));
        let peak = 0;
        for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
        const h = Math.max(1, peak * height * 0.8);
        ctx.fillRect(x, (height - h) / 2, 1, h);
      }
    };
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(canvas);
    const stop = onVisuals(draw);
    return () => {
      resize.disconnect();
      stop();
    };
  }, [asset.id]);
  return (
    <div className="relative h-full min-h-0 w-full">
      <canvas ref={ref} aria-hidden="true" className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-y-0 w-px bg-bright" style={{ left: `${at * 100}%` }} />
    </div>
  );
}

type SourceKind = 'media' | 'cut' | 'edit';

/** The same bars as the timeline viewer, so switching between them moves nothing. */
function SourceHead({ kind, children }: { kind: SourceKind; children: ReactNode }) {
  const row = 'flex shrink-0 items-center gap-1 border-b border-line px-2 text-bright [&_.tool]:h-5.5 [&_.tool]:min-w-6';
  if (kind === 'edit') {
    return (
      <>
        <div className={`${row} h-6`}><ViewerModes /></div>
        <div className={`${row} h-7.5`}>{children}</div>
      </>
    );
  }
  return (
    <div className={`${row} ${kind === 'cut' ? 'h-7.5' : 'h-6'}`}>
      <ViewerModes />
      {children}
    </div>
  );
}

function Clip({ asset, kind }: { asset: Asset; kind: SourceKind }) {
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

  const at = (t: number) => `${Math.max(0, Math.min(1, t / length)) * 100}%`;

  return (
    <>
      <SourceHead kind={kind}>
        <span className="tabular-nums">{!still && timecode(range ? range.out - range.in : length, fps)}</span>
        <h2 className="min-w-0 flex-1 truncate text-center" title={asset.name}>{asset.name}</h2>
        <span className="tabular-nums">{!still && timecode(time, fps)}</span>
      </SourceHead>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-well">
        {missing ? (
          <p className="text-alert">File missing. Import it again to relink it.</p>
        ) : failed ? (
          <p className="p-4 text-center">This format cannot be previewed here, but it works on the timeline.</p>
        ) : still ? (
          url && <img src={url} alt={asset.name} className="h-full min-h-0 w-full object-contain" />
        ) : (
          <>
            {asset.kind === 'audio' && <Waveform asset={asset} at={time / length} />}
            {url && (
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
            )}
          </>
        )}
      </div>
      {!still && (
        <>
          <div className="relative mx-3 h-4 shrink-0 has-focus-visible:outline-1 has-focus-visible:outline-[#6ea8ff]">
            <div className="absolute inset-x-0 top-[7px] h-0.5 bg-[#4a4b50]" />
            {range && (
              <div
                className="absolute top-[3px] h-2.5 border-x-2 border-mark bg-mark/35"
                style={{ left: at(range.in), right: `calc(100% - ${at(range.out)})` }}
              />
            )}
            <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-bright" style={{ left: at(time) }} />
            <input
              type="range"
              aria-label="Position in clip"
              className="absolute inset-0 h-full w-full opacity-0 [&::-webkit-slider-thumb]:w-px"
              min={0}
              max={length}
              step={1e6 / fps}
              value={time}
              onChange={(e) => seek(e.target.valueAsNumber)}
            />
          </div>
          <div className="@container grid h-8.5 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-2">
            <div className="flex items-center">
              <Tool icon="markIn" label="Set clip in point" size={18} onClick={() => mark('in')} />
              <Tool icon="markOut" label="Set clip out point" size={18} onClick={() => mark('out')} />
              <Tool icon="close" label="Clear clip in and out" size={14} disabled={!range} onClick={() => editor().set({ sourceRange: null })} />
              {range && (
                <span className="hidden pl-2 text-[11px] whitespace-nowrap tabular-nums @xl:inline">
                  {timecode(range.in, fps)} to {timecode(range.out, fps)}
                </span>
              )}
            </div>
            <div className="flex">
              <Tool icon="stepBack" label="Clip back one frame" size={18} onClick={() => seek(time - 1e6 / fps)} />
              <Tool
                icon={playing ? 'pause' : 'play'}
                label={playing ? 'Pause clip' : 'Play clip'}
                size={18}
                disabled={failed || missing}
                onClick={() => (playing ? media.current?.pause() : void media.current?.play())}
              />
              <Tool icon="stepForward" label="Clip forward one frame" size={18} onClick={() => seek(time + 1e6 / fps)} />
            </div>
            <span className="pr-1 text-right text-[11px] tabular-nums" title={range ? 'Length between in and out' : 'Clip length'}>
              {timecode(range ? range.out - range.in : length, fps)}
            </span>
          </div>
        </>
      )}
    </>
  );
}

/** Plays media from the pool and picks the part to use. */
export function SourceViewer({ kind = 'media' }: { kind?: SourceKind }) {
  const asset = useActiveAsset();
  return (
    <section aria-label="Source viewer" className="flex min-h-0 min-w-0 flex-col bg-base">
      {asset ? (
        <Clip key={asset.id} asset={asset} kind={kind} />
      ) : (
        <>
          <SourceHead kind={kind}><h2 className="flex-1 text-center">Source</h2></SourceHead>
          <p className="grid flex-1 place-items-center bg-well p-4 text-center text-dim">Select media in the pool to view it</p>
        </>
      )}
    </section>
  );
}
