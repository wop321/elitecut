import { useEffect, useRef, type ReactNode } from 'react';
import { player } from '../engine/player';
import { updateTrack } from '../model/ops';
import type { Project, Track } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { useGesture } from './Inspector';

/** Position on the meter, 0..1. The scale is finer near 0 dB, where it matters. */
const position = (db: number) => Math.max(0, Math.min(1, 1 - (Math.min(0, db) / -60) ** 0.75));
const MARKS = [0, -5, -10, -15, -20, -30, -40, -50];

export function Meters({ transport = true }: { transport?: boolean }) {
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
      {transport && <div className="h-12 w-full border-t border-line" />}
    </section>
  );
}

/** A small live meter for one track. */
function TrackMeter({ trackId }: { trackId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const playing = useEditor((s) => s.playing);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const level = position(Math.max(...player.levels(trackId)));
      ref.current!.style.transform = `scaleY(${level})`;
      if (playing) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [trackId, playing]);
  return (
    <div className="w-2 overflow-hidden bg-black">
      <div ref={ref} className="h-full w-full origin-bottom bg-[#4fc06f]" />
    </div>
  );
}

interface FaderProps {
  name: string;
  value: number;
  onEdit(value: number): (p: Project) => Project;
  children?: ReactNode;
}

function Fader({ name, value, onEdit, children }: FaderProps) {
  const { begin, end, apply } = useGesture();
  return (
    <>
      <div className="flex min-h-16 flex-1 gap-1.5">
        <input
          type="range"
          aria-label={`${name} volume`}
          className="h-full min-h-0 w-6 [direction:rtl] [writing-mode:vertical-lr]"
          min={0}
          max={2}
          step={0.01}
          value={value}
          onPointerDown={begin}
          onPointerUp={end}
          onPointerCancel={end}
          onDoubleClick={() => apply(onEdit(1))}
          onChange={(e) => apply(onEdit(e.target.valueAsNumber))}
        />
        {children}
      </div>
      <span className="text-bright tabular-nums">{Math.round(value * 100)}%</span>
      <span className="w-full truncate px-1 text-center text-xs">{name}</span>
    </>
  );
}

const BANDS = [
  ['high', 'High'],
  ['mid', 'Mid'],
  ['low', 'Low'],
] as const;

interface KnobProps {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  text: string;
  onEdit(value: number): (p: Project) => Project;
}

function Dial({ label, name, value, min, max, step, text, onEdit }: KnobProps) {
  const { begin, end, apply } = useGesture();
  return (
    <label className="block w-full px-2 text-xs">
      <span className="flex justify-between">
        {label}
        <span className="text-bright tabular-nums">{text}</span>
      </span>
      <input
        type="range"
        aria-label={`${name} ${label}`}
        className="w-full"
        {...{ min, max, step, value }}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => apply(onEdit(0))}
        onChange={(e) => apply(onEdit(e.target.valueAsNumber))}
      />
    </label>
  );
}

function Strip({ track, full }: { track: Track; full: boolean }) {
  const set = (patch: Partial<Track>) => (p: Project) => updateTrack(p, track.id, patch);
  const eq = track.eq ?? { low: 0, mid: 0, high: 0 };
  const pan = track.pan ?? 0;
  return (
    <div className={`flex shrink-0 flex-col items-center gap-2 border-r border-line py-3 ${full ? 'w-26' : 'w-16'}`}>
      {full && (
        <>
          {BANDS.map(([band, label]) => (
            <Dial
              key={band}
              label={label}
              name={track.name}
              value={eq[band]}
              min={-18}
              max={18}
              step={0.5}
              text={`${eq[band] > 0 ? '+' : ''}${eq[band]} dB`}
              onEdit={(v) => set({ eq: { ...eq, [band]: v } })}
            />
          ))}
          <Dial
            label="Pan"
            name={track.name}
            value={pan}
            min={-1}
            max={1}
            step={0.05}
            text={pan ? `${Math.round(Math.abs(pan) * 100)}${pan < 0 ? 'L' : 'R'}` : 'C'}
            onEdit={(v) => set({ pan: v })}
          />
        </>
      )}
      <div className="flex gap-1">
        {([['M', 'muted', 'Mute'], ['S', 'solo', 'Solo']] as const).map(([letter, key, name]) => (
          <button
            key={key}
            aria-pressed={!!track[key]}
            aria-label={`${name} ${track.name}`}
            title={name}
            onClick={() => editor().commit(set({ [key]: !track[key] }))}
            className={`h-5.5 w-5.5 rounded-sm border border-black text-xs font-semibold ${
              track[key] ? (key === 'solo' ? 'bg-[#e0c04a] text-black' : 'bg-mark text-white') : 'bg-raised'
            }`}
          >
            {letter}
          </button>
        ))}
      </div>
      <Fader name={track.name} value={track.volume ?? 1} onEdit={(volume) => set({ volume })}>
        <TrackMeter trackId={track.id} />
      </Fader>
    </div>
  );
}

/** Full strips add an equalizer and pan. */
export function Mixer({ full = false }: { full?: boolean }) {
  const tracks = useEditor((s) => s.project.tracks);
  const master = useEditor((s) => s.project.masterVolume ?? 1);
  return (
    <aside aria-label="Mixer" className="flex min-h-0 overflow-auto bg-panel">
      {tracks.filter((t) => t.kind !== 'text').map((t) => (
        <Strip key={t.id} track={t} full={full} />
      ))}
      <div className="flex w-16 shrink-0 flex-col items-center justify-end gap-2 py-3">
        <Fader name="Main" value={master} onEdit={(v) => (p) => ({ ...p, masterVolume: v })} />
      </div>
    </aside>
  );
}
