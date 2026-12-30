import { useEffect, useRef } from 'react';
import { player } from '../engine/player';
import { editor, useEditor } from '../state/store';
import { prepare } from './drawTimeline';

/** Turns dB into a height, 0..1. */
export type Taper = (db: number) => number;

const FLOOR = -60;
/** Full scale at the top. Finer near 0 dB, where it matters. */
export const meterTaper: Taper = (db) => 1 - (Math.max(0, Math.min(60, -db)) / 60) ** 0.75;
export const METER_MARKS = [0, -5, -10, -15, -20, -30, -40, -50];

const WELL = '#0c0c0e';
const ZONES = [
  { from: FLOOR, to: -12, color: '#3fae63' },
  { from: -12, to: -3, color: '#dcbc3f' },
  { from: -3, to: 20, color: '#e5533d' },
];
const zoneColor = (db: number) => (ZONES.findLast((z) => db >= z.from) ?? ZONES[0]).color;

/** Fall in dB per second, while playing and after stopping. */
const FALL = { playing: 26, stopped: 90 };
const HOLD_MS = 1200;
/** One history column covers this long. */
const HISTORY_MS = 40;
const HISTORY_LENGTH = 1024;

interface Reading {
  /** What the bars show, left and right. */
  shown: number[];
  /** Held peaks. */
  peak: number[];
  heldAt: number[];
  /** Loudest since playback last started. */
  max: number[];
  history: number[];
  pushedAt: number;
}

/** The whole mix is stored under an empty id. */
const readings = new Map<string, Reading>();
/** Everything that redraws with the levels, and whose levels it shows. */
const painters = new Map<() => void, string>();
let frame = 0;
let last = 0;

function readingOf(id: string): Reading {
  let r = readings.get(id);
  if (!r) {
    const silent = () => [-120, -120];
    r = { shown: silent(), peak: silent(), heldAt: [0, 0], max: silent(), history: [], pushedAt: 0 };
    readings.set(id, r);
  }
  return r;
}

/** One loop reads each level once a frame, for every meter on the page. */
function tick(now: number) {
  const { playing } = editor();
  const seconds = Math.min(0.1, Math.max(0, now - last) / 1000);
  const fall = (playing ? FALL.playing : FALL.stopped) * seconds;
  last = now;
  let active = playing;
  for (const id of new Set(painters.values())) {
    const r = readingOf(id);
    const levels = player.levels(id || undefined);
    levels.forEach((db, i) => {
      r.shown[i] = Math.max(db, r.shown[i] - fall, -120);
      r.max[i] = Math.max(r.max[i], db);
      if (db >= r.peak[i]) {
        r.peak[i] = db;
        r.heldAt[i] = now;
      } else if (!playing || now - r.heldAt[i] > HOLD_MS) {
        r.peak[i] = Math.max(r.shown[i], r.peak[i] - fall);
      }
      if (r.shown[i] > FLOOR || r.peak[i] > FLOOR) active = true;
    });
    if (playing && now - r.pushedAt >= HISTORY_MS) {
      r.pushedAt = now;
      r.history.push(Math.max(...levels));
      if (r.history.length > HISTORY_LENGTH) r.history.shift();
    }
  }
  for (const paint of painters.keys()) paint();
  frame = active && painters.size ? requestAnimationFrame(tick) : 0;
}

function wake() {
  if (frame) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

useEditor.subscribe((s, prev) => {
  if (s.playing === prev.playing) return;
  if (s.playing) for (const r of readings.values()) r.max.fill(-120);
  wake();
});

/** Calls `paint` now and whenever the levels of a track, or of the whole mix, change. */
function useLevels(trackId: string | undefined, paint: (r: Reading) => void) {
  const latest = useRef(paint);
  useEffect(() => {
    latest.current = paint;
  });
  useEffect(() => {
    const id = trackId ?? '';
    const run = () => latest.current(readingOf(id));
    painters.set(run, id);
    wake();
    return () => void painters.delete(run);
  }, [trackId]);
}

function drawBar(ctx: CanvasRenderingContext2D, x: number, width: number, height: number, db: number, peak: number, taper: Taper) {
  const y = (level: number) => height * (1 - taper(level));
  for (const { from, to, color } of ZONES) {
    if (y(from) - y(to) <= 0) continue;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.13;
    ctx.fillRect(x, y(to), width, y(from) - y(to));
    ctx.globalAlpha = 1;
    if (db > from) ctx.fillRect(x, y(Math.min(db, to)), width, y(from) - y(Math.min(db, to)));
  }
  ctx.fillStyle = WELL;
  ctx.beginPath();
  for (let line = height - 3; line > 0; line -= 3) ctx.rect(x, line, width, 1);
  ctx.fill();
  if (peak > FLOOR) {
    ctx.fillStyle = zoneColor(peak);
    ctx.fillRect(x, Math.max(0, y(peak) - 1), width, 2);
  }
}

interface MeterProps {
  /** Leave out for the whole mix. */
  trackId?: string;
  taper?: Taper;
  /** Width of each bar. Left out, the two bars fill the canvas. */
  bar?: number;
  /** Plots recent levels in the space beside the bars. */
  history?: boolean;
  className?: string;
}

/** Live left and right levels with peak hold. */
export function LevelMeter({ trackId, taper = meterTaper, bar, history = false, className = '' }: MeterProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 0, height: 0 });
  useLevels(trackId, (r) => {
    const { width, height } = size.current;
    if (!width || !height) return;
    const ctx = prepare(canvas.current!, width, height);
    const thick = bar ?? (width - 1) / 2;
    for (const i of [0, 1]) drawBar(ctx, i * (thick + 1), thick, height, r.shown[i], r.peak[i], taper);
    const left = thick * 2 + 6;
    if (!history || width - left < 16) return;
    ctx.fillStyle = '#26262b';
    for (const db of [0, -10, -20, -30, -40]) ctx.fillRect(left, Math.round(height * (1 - taper(db))), width - left, 1);
    const from = Math.max(left, width - r.history.length);
    for (let x = from; x < width; x++) {
      const db = r.history[r.history.length - Math.ceil(width - x)];
      const h = height * taper(db);
      ctx.fillStyle = zoneColor(db);
      ctx.globalAlpha = 0.4;
      ctx.fillRect(x, height - h, 1, h);
      ctx.globalAlpha = 1;
      if (h) ctx.fillRect(x, height - h, 1, 1);
    }
  });
  useEffect(() => {
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      size.current = { width: Math.floor(width), height: Math.floor(height) };
      wake();
    });
    resize.observe(canvas.current!.parentElement!);
    return () => resize.disconnect();
  }, []);
  return (
    <div aria-hidden="true" className={`relative min-h-0 overflow-hidden bg-[#0c0c0e] ${className}`}>
      <canvas ref={canvas} className="absolute top-0 left-0 h-full w-full" />
    </div>
  );
}

/** The loudest level since playback last started. Red once it reaches 0 dB. */
export function PeakLevel({ trackId, channel }: { trackId?: string; channel?: 0 | 1 }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLevels(trackId, (r) => {
    const db = channel === undefined ? Math.max(...r.max) : r.max[channel];
    const text = db > FLOOR ? `${db > 0 ? '+' : ''}${db.toFixed(1)}` : '-inf';
    if (ref.current!.textContent !== text) ref.current!.textContent = text;
    ref.current!.style.color = db >= 0 ? 'var(--color-alert)' : '';
  });
  return <span ref={ref} title="Highest peak since playback started, in dB" className="tabular-nums" />;
}

/** Numbers beside a meter or fader. Short scales leave out the crowded ones. */
export function Scale({ marks, taper, className = '' }: { marks: number[]; taper: Taper; className?: string }) {
  return (
    <div aria-hidden="true" className={`relative text-right text-[10px] [container-type:size] leading-none text-dim tabular-nums ${className}`}>
      {marks.map((db) => (
        <span key={db} className={`absolute right-0 -translate-y-1/2 ${db === -30 || db === -50 ? '[@container_(max-height:170px)]:hidden' : ''}`} style={{ top: `${(1 - taper(db)) * 100}%` }}>
          {db > 0 ? `+${db}` : db}
        </span>
      ))}
    </div>
  );
}
