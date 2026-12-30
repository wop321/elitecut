import { useEffect, useRef } from 'react';
import { player } from '../engine/player';
import { updateTrack } from '../model/ops';
import type { Track } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { useGesture } from './Inspector';

/** Position on the meter, 0..1. The scale is finer near 0 dB, where it matters. */
const position = (db: number) => Math.max(0, Math.min(1, 1 - (Math.min(0, db) / -60) ** 0.75));
const MARKS = [0, -5, -10, -15, -20, -30, -40, -50];

export function Meters() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const muted = useEditor((s) => s.muted);
  const playing = useEditor((s) => s.playing);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    const shown = [0, 0];
    let frame = 0;
    const draw = () => {
      const h = (c.height = c.clientHeight);
      const w = (c.width = c.clientWidth);
      const bar = (w - 2) / 2;
      const gradient = ctx.createLinearGradient(0, h, 0, 0);
      gradient.addColorStop(0, '#2f9e5c');
      gradient.addColorStop(position(-14), '#4fc06f');
      gradient.addColorStop(position(-8), '#e0c04a');
      gradient.addColorStop(1, '#e5533d');
      player.levels().forEach((db, i) => {
        shown[i] = Math.max(position(db), shown[i] - 0.02); // falls slower than it rises
        ctx.fillStyle = '#121214';
        ctx.fillRect(i * (bar + 2), 0, bar, h);
        ctx.fillStyle = gradient;
        ctx.fillRect(i * (bar + 2), h * (1 - shown[i]), bar, h * shown[i]);
      });
      if (playing || shown.some((v) => v > 0)) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <section aria-label="Audio levels" className="flex min-h-0 w-16 flex-col items-center bg-base">
      <div className="grid h-8.5 place-items-center">
        <Tool
          icon={muted ? 'speakerOff' : 'speaker'}
          label={muted ? 'Unmute preview' : 'Mute preview'}
          on={!muted}
          onClick={() => editor().set({ muted: !muted })}
        />
      </div>
      <div className="flex min-h-0 w-full flex-1 gap-1.5 px-2.5 pt-2 pb-3">
        <div aria-hidden="true" className="relative w-6 text-right text-[10px] text-dim tabular-nums">
          {MARKS.map((db) => (
            <span key={db} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - position(db)) * 100}%` }}>
              {db}
            </span>
          ))}
        </div>
        <canvas ref={canvas} className="h-full min-w-0 flex-1 border border-black" />
      </div>
      <div className="h-12 w-full border-t border-line" />
    </section>
  );
}

function Fader({ track }: { track: Track }) {
  const { begin, end, apply } = useGesture();
  const volume = track.volume ?? 1;
  return (
    <div className="flex w-16 shrink-0 flex-col items-center gap-2 border-r border-line py-3">
      <Tool
        icon={track.muted ? 'speakerOff' : 'speaker'}
        label={`Mute ${track.name}`}
        on={!track.muted}
        onClick={() => editor().commit((p) => updateTrack(p, track.id, { muted: !track.muted }))}
      />
      <input
        type="range"
        aria-label={`${track.name} volume`}
        className="min-h-0 w-6 flex-1 [direction:rtl] [writing-mode:vertical-lr]"
        min={0}
        max={2}
        step={0.01}
        value={volume}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => apply((p) => updateTrack(p, track.id, { volume: 1 }))}
        onChange={(e) => {
          const { valueAsNumber } = e.target;
          apply((p) => updateTrack(p, track.id, { volume: valueAsNumber }));
        }}
      />
      <span className="text-bright tabular-nums">{Math.round(volume * 100)}%</span>
      <span className="w-full truncate px-1 text-center text-xs">{track.name}</span>
    </div>
  );
}

export function Mixer() {
  const tracks = useEditor((s) => s.project.tracks);
  return (
    <aside aria-label="Mixer" className="flex min-h-0 overflow-x-auto bg-panel">
      {tracks.filter((t) => t.kind !== 'text').map((t) => (
        <Fader key={t.id} track={t} />
      ))}
    </aside>
  );
}
