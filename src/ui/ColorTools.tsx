import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { player } from '../engine/player';
import { neutralGrade, sampleCurve } from '../model/look';
import type { CurvePoint, Effect, Grade, Project, Wheel } from '../model/types';
import { editor } from '../state/store';
import { Looks, Mini, SavedGrades, SaveGrade } from './ColorGallery';
import { paint, SHOT, type Picture } from './ColorThumbs';
import { JogWheel, NumberBox, Reset, Section, Slider, useGesture } from './fields';

export interface GradeEditor {
  grade: Grade;
  /** Returns an edit that changes the grade. */
  edit(patch: Partial<Grade>): (p: Project) => Project;
}

const RGB = ['#d3302a', '#27a043', '#2f6bd8'];

// --- Wheels ---

/** Unit directions of red, green and blue on the wheel, red at the top left. */
const AXES = [110, 230, 350].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a), -Math.sin(a)];
});

const PARTS = [['Master', '#dcdce0', 3], ['Red', RGB[0], 0], ['Green', RGB[1], 1], ['Blue', RGB[2], 2]] as const;

function ColorWheel({ name, value, range, size, neutral = 0, onEdit }: {
  name: string;
  value: Wheel;
  /** Amount at the rim. */
  range: number;
  /** The number shown for no change. */
  neutral?: number;
  /** Classes that give the wheel its height; it stays round inside. */
  size: string;
  onEdit(value: Wheel): (p: Project) => Project;
}) {
  const { begin, end, apply } = useGesture();
  const x = ((2 / 3) * AXES.reduce((n, [ax], i) => n + value[i] * ax, 0)) / range;
  const y = ((2 / 3) * AXES.reduce((n, [, ay], i) => n + value[i] * ay, 0)) / range;
  // Numbers can push the puck past the rim, so keep it where it can be grabbed.
  const rim = Math.max(1, Math.hypot(x, y));

  const set = (px: number, py: number) => {
    const k = Math.min(1, 1 / (Math.hypot(px, py) || 1));
    const [r, g, b] = AXES.map(([ax, ay]) => (px * ax + py * ay) * k * range);
    apply(onEdit([r, g, b, value[3]]));
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (!(e.buttons & 1)) return;
    if (e.type === 'pointerdown') {
      e.currentTarget.setPointerCapture(e.pointerId);
      begin();
    }
    const rect = e.currentTarget.getBoundingClientRect();
    set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      ((e.clientY - rect.top) / rect.height) * 2 - 1,
    );
  };
  const nudge = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] } as Record<string, number[]>;
  const part = (i: number) => (v: number) => onEdit(value.map((old, k) => (k === i ? v : old)) as Wheel);

  return (
    <div role="group" aria-label={name} className="flex min-h-0 min-w-0 flex-col items-center justify-between gap-1.5">
      <div className="flex h-5 w-full max-w-40 shrink-0 items-center">
        <span className="w-5" />
        <span className="flex-1 text-center text-bright">{name}</span>
        <Reset label={name} disabled={value.every((v) => !v)} onClick={() => apply(onEdit([0, 0, 0, 0]))} />
      </div>
      <div className={`grid w-full place-items-center [container-type:size] ${size}`}>
        <div className="aspect-square w-[min(100cqw,100cqh)] max-w-25 rounded-full bg-[#121314] p-[8%]">
        <div
          role="slider"
          tabIndex={0}
          aria-label={`${name} color balance`}
          aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
          aria-valuetext={value.slice(0, 3).map((v, i) => `${'RGB'[i]} ${v.toFixed(2)}`).join(', ')}
          onPointerDown={drag}
          onPointerMove={drag}
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={(e) => {
            const by = nudge[e.key];
            if (!by) return;
            e.preventDefault();
            e.stopPropagation();
            set(x + by[0], y + by[1]);
          }}
          className="relative aspect-square w-full cursor-crosshair touch-none rounded-full p-[2.5px]"
          style={{ background: 'conic-gradient(from -20deg, #f0342c, #e02fd2, #3a48f2, #22cfe0, #27cf3c, #e2dc2a, #f0342c)' }}
        >
          <div className="h-full w-full rounded-full bg-[#2f3035]" />
          <svg viewBox="0 0 100 100" aria-hidden="true" className="pointer-events-none absolute inset-0">
            <path d="M5 50H95M50 5V95" stroke="#5a5b60" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <path d={`M50 50L${50 + (x / rim) * 47} ${50 + (y / rim) * 47}`} stroke="#94959a" vectorEffect="non-scaling-stroke" />
          </svg>
          <div
            className="pointer-events-none absolute size-1.75 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#dcdce0]"
            style={{ left: `${50 + (x / rim) * 47}%`, top: `${50 + (y / rim) * 47}%` }}
          />
        </div>
        </div>
      </div>
      <div className="w-full max-w-40 shrink-0">
        <div className="mb-2 grid grid-cols-4 gap-1.5">
          {PARTS.map(([part_, accent, i]) => (
            <NumberBox
              key={part_}
              label={`${name} ${part_.toLowerCase()}`}
              value={value[i] + neutral}
              min={neutral - range}
              max={neutral + range}
              step={0.005}
              digits={2}
              accent={accent}
              className="w-full border-b-2! px-0! text-[12px]"
              onEdit={(v) => part(i)(v - neutral)}
            />
          ))}
        </div>
        <JogWheel label={`${name} master`} value={value[3]} min={-range} max={range} step={range / 200} onEdit={part(3)} />
      </div>
    </div>
  );
}

export function Wheels({ grade, edit, stacked = false }: GradeEditor & { stacked?: boolean }) {
  const size = stacked ? 'h-28' : 'min-h-0 flex-1';
  return (
    <div className={stacked ? 'grid grid-cols-2 gap-x-3 gap-y-3 px-2.5 pt-1' : 'grid min-h-0 min-w-0 flex-1 grid-cols-4 grid-rows-[minmax(0,1fr)] gap-4 px-4 pt-1.5 pb-2.5'}>
      <ColorWheel size={size} name="Lift" value={grade.lift} range={0.3} onEdit={(lift) => edit({ lift })} />
      <ColorWheel size={size} name="Gamma" value={grade.gamma} range={0.6} onEdit={(gamma) => edit({ gamma })} />
      <ColorWheel size={size} name="Gain" value={grade.gain} neutral={1} range={0.8} onEdit={(gain) => edit({ gain })} />
      <ColorWheel size={size} name="Offset" value={grade.offset} range={0.3} onEdit={(offset) => edit({ offset })} />
    </div>
  );
}

// --- Adjustments ---

interface Setting {
  key: 'temperature' | 'tint' | 'contrast' | 'pivot' | 'saturation' | 'hue';
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  /** Shown value for each stored unit. */
  scale: number;
  /** Colours of the line under the value. */
  line: string;
}

const TOP: Setting[] = [
  { key: 'temperature', label: 'Temp', min: -100, max: 100, step: 1, digits: 1, scale: 100, line: '#3b7bd8, #d88f3b' },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, digits: 2, scale: 100, line: '#2fb45a, #c93bb4' },
  { key: 'contrast', label: 'Contrast', min: 0, max: 2, step: 0.005, digits: 3, scale: 1, line: '#222, #ddd' },
  { key: 'pivot', label: 'Pivot', min: 0, max: 1, step: 0.005, digits: 3, scale: 1, line: '#555, #888, #555' },
];
const BOTTOM: Setting[] = [
  { key: 'saturation', label: 'Saturation', min: 0, max: 100, step: 0.25, digits: 2, scale: 50, line: '#777, #c93bb4, #3b7bd8, #2fb45a' },
  { key: 'hue', label: 'Hue', min: -180, max: 180, step: 1, digits: 2, scale: 1, line: '#d3302a, #d8c43b, #2fb45a, #3b7bd8, #c93bb4' },
];
const NEUTRAL = neutralGrade();

function Values({ settings, grade, edit }: GradeEditor & { settings: Setting[] }) {
  return (
    <div className="flex h-8.5 shrink-0 items-center justify-evenly px-3">
      {settings.map(({ key, label, scale, line, ...limits }) => (
        <div key={key} className="flex items-center">
          <span className="pr-1.5">{label}</span>
          <span className="relative">
            <NumberBox label={label} {...limits} className="w-12" value={grade[key] * scale} onEdit={(v) => edit({ [key]: v / scale })} />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 bottom-0 h-0.5" style={{ background: `linear-gradient(90deg, ${line})` }} />
          </span>
          <Reset
            label={label}
            disabled={Math.abs(grade[key] - NEUTRAL[key]) < 1e-6}
            onClick={() => editor().commit(edit({ [key]: NEUTRAL[key] }))}
          />
        </div>
      ))}
    </div>
  );
}

/** Wheels with the tone and balance values around them, filling the height given. */
export function Primaries(props: GradeEditor) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Values settings={TOP} {...props} />
      <div className="flex min-h-0 flex-1 border-y border-line"><Wheels {...props} /></div>
      <Values settings={BOTTOM} {...props} />
    </div>
  );
}

/** The same values as rows with sliders, for a narrow column. */
export function Adjustments({ grade, edit }: GradeEditor) {
  return [...TOP, ...BOTTOM].map(({ key, label, scale, line: _, ...limits }) => (
    <Slider
      key={key}
      label={label}
      {...limits}
      value={grade[key] * scale}
      reset={NEUTRAL[key] * scale}
      onEdit={(v) => edit({ [key]: v / scale })}
    />
  ));
}

// --- Curves ---

const CHANNELS = [
  ['y', 'All', '#dcdce0'],
  ['r', 'Red', RGB[0]],
  ['g', 'Green', RGB[1]],
  ['b', 'Blue', RGB[2]],
] as const;
type Channel = (typeof CHANNELS)[number][0];

const straight = (): CurvePoint[] => [[0, 0], [1, 1]];
const isStraight = (points: CurvePoint[]) => JSON.stringify(points) === '[[0,0],[1,1]]';

let reader: CanvasRenderingContext2D | null = null;

/** Tones reaching this curve: the picture with everything that runs before it. */
function histogram(picture: Picture, effects: Effect[] | undefined, grade: Grade, channel: Channel) {
  if (!reader) {
    const canvas = Object.assign(document.createElement('canvas'), SHOT);
    reader = canvas.getContext('2d', { willReadFrequently: true })!;
  }
  const curves = { y: channel === 'y' ? straight() : grade.curves.y, r: straight(), g: straight(), b: straight() };
  paint(reader, picture, effects, { ...grade, curves });
  const { data } = reader.getImageData(0, 0, SHOT.width, SHOT.height);
  const bins = new Uint32Array(64);
  const channels = channel === 'y' ? [0, 1, 2] : ['rgb'.indexOf(channel)];
  for (let i = 0; i < data.length; i += 4) for (const c of channels) bins[data[i + c] >> 2]++;
  // Letterbox bars and flat colours would hide everything else.
  const top = [...bins].sort((a, b) => b - a)[3] || 1;
  return `M0 100${Array.from(bins, (n, i) => `L${((i + 0.5) / 64) * 100} ${100 - Math.min(1, n / top) * 90}`).join('')}L100 100Z`;
}

interface CurvesProps extends GradeEditor {
  /** Shown at the left of the title strip. */
  title?: ReactNode;
  picture: Picture | null;
  effects?: Effect[];
}

export function Curves({ grade, edit, title, picture, effects }: CurvesProps) {
  const [channel, setChannel] = useState<Channel>('y');
  const [showTones, setShowTones] = useState(true);
  const { begin, end, apply } = useGesture();
  const points = grade.curves[channel];
  const color = CHANNELS.find(([id]) => id === channel)![2];
  const update = (next: CurvePoint[]) => edit({ curves: { ...grade.curves, [channel]: next } });
  const path = Array.from(sampleCurve(points, 65), (y, i) => `${i ? 'L' : 'M'}${(i / 64) * 100} ${(1 - y) * 100}`).join('');
  const tones = useMemo(
    () => (picture && showTones ? histogram(picture, effects, grade, channel) : undefined),
    [picture, showTones, effects, grade, channel],
  );

  const press = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const at = (m: { clientX: number; clientY: number }): CurvePoint => [
      Math.max(0, Math.min(1, (m.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, 1 - (m.clientY - rect.top) / rect.height)),
    ];
    const start = at(e);
    begin();
    let index = points.findIndex(([x, y]) => Math.hypot(x - start[0], y - start[1]) < 0.06);
    const current = [...points];
    if (index < 0) {
      index = current.findIndex(([x]) => x > start[0]);
      if (index < 0) index = current.length;
      current.splice(index, 0, start);
      apply(update([...current]));
    }
    svg.setPointerCapture(e.pointerId);
    svg.onpointermove = (m) => {
      const [x, y] = at(m);
      const lo = index ? current[index - 1][0] + 0.01 : 0;
      const hi = index < current.length - 1 ? current[index + 1][0] - 0.01 : 1;
      current[index] = [Math.max(lo, Math.min(hi, x)), y];
      apply(update([...current]));
    };
    svg.onlostpointercapture = () => {
      svg.onpointermove = null;
      svg.onlostpointercapture = null;
      end();
    };
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="panel-title pr-1.5">
        {title}
        <span className="ml-auto flex items-center gap-0.5">
          {CHANNELS.map(([id, name, tint]) => (
            <button
              key={id}
              aria-label={`${name} curve`}
              aria-pressed={channel === id}
              title={`${name} curve`}
              onClick={() => setChannel(id)}
              className={`relative h-5 min-w-6 rounded-xs px-1 text-[11px] font-semibold ${channel === id ? 'bg-raised' : 'hover:bg-panel'}`}
              style={{ color: tint }}
            >
              {id === 'y' ? 'All' : name[0]}
              {!isStraight(grade.curves[id]) && <span className="absolute inset-x-1.5 bottom-px h-px bg-current" />}
            </button>
          ))}
          <span className={showTones ? 'text-bright [&>button]:text-bright' : ''}>
            <Mini
              label={showTones ? 'Hide histogram' : 'Show histogram'}
              d="M2.500 13.500V10M5.300 13.500V6M8 13.500V3M10.700 13.500V7.500M13.500 13.500V11"
              onClick={() => setShowTones(!showTones)}
            />
          </span>
          <Reset
            label={`${CHANNELS.find(([id]) => id === channel)![1].toLowerCase()} curve`}
            disabled={isStraight(points)}
            onClick={() => apply(update(straight()))}
          />
        </span>
      </div>
      <div className="flex min-h-0 flex-1 bg-panel p-2.5">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`${CHANNELS.find(([id]) => id === channel)![1]} curve. Click to add a point, drag to move it, double-click to remove it.`}
          className="min-h-0 w-full cursor-crosshair touch-none overflow-visible bg-well outline-1 outline-black"
          onPointerDown={press}
          onDoubleClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width;
            const i = points.findIndex(([px], k) => k > 0 && k < points.length - 1 && Math.abs(px - x) < 0.06);
            if (i > 0) apply(update(points.filter((_, k) => k !== i)));
          }}
        >
          {tones && <path d={tones} fill={color} opacity="0.160" />}
          <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" stroke="#34343b" fill="none" vectorEffect="non-scaling-stroke" />
          <path d="M0 100L100 0" stroke="#4a4a53" strokeDasharray="3 3" fill="none" vectorEffect="non-scaling-stroke" />
          <path d={path} stroke={color} strokeWidth="1.500" fill="none" vectorEffect="non-scaling-stroke" />
          {points.map(([x, y], i) => (
            // A zero-length round line stays circular when the box is stretched.
            <path key={i} d={`M${x * 100} ${(1 - y) * 100}h0`} stroke={color} strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
      </div>
    </div>
  );
}

// --- Scopes ---

const SCOPES = ['Parade', 'Waveform', 'Vectorscope', 'Histogram'] as const;
type Scope = (typeof SCOPES)[number];
const W = 256;
const H = 144;

function drawScope(ctx: CanvasRenderingContext2D, scope: Scope, pixels: Uint8ClampedArray) {
  const { width, height } = ctx.canvas;
  const image = ctx.createImageData(width, height);
  const out = image.data;
  for (let i = 0; i < out.length; i += 4) out[i + 3] = 255;
  const plot = (x: number, y: number, r: number, g: number, b: number) => {
    const i = ((y | 0) * width + (x | 0)) * 4;
    out[i] += r;
    out[i + 1] += g;
    out[i + 2] += b;
  };
  const bins = [0, 1, 2].map(() => new Uint32Array(256));
  for (let i = 0, n = 0; i < pixels.length; i += 4, n++) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const column = (n % W) / W;
    const y = (v: number) => (1 - v / 255) * (height - 1);
    if (scope === 'Parade') {
      const third = width / 3;
      plot(column * third, y(r), 70, 4, 4);
      plot(third + column * third, y(g), 4, 70, 4);
      plot(2 * third + column * third, y(b), 4, 14, 90);
    } else if (scope === 'Waveform') {
      plot(column * width, y(0.2126 * r + 0.7152 * g + 0.0722 * b), 40, 40, 40);
    } else if (scope === 'Vectorscope') {
      const u = (-0.1146 * r - 0.3854 * g + 0.5 * b) / 255;
      const v = (0.5 * r - 0.4542 * g - 0.0458 * b) / 255;
      const radius = Math.min(width, height);
      plot(width / 2 + u * radius * 0.98, height / 2 - v * radius * 0.98, 20 + r / 6, 20 + g / 6, 20 + b / 6);
    } else {
      bins[0][r]++;
      bins[1][g]++;
      bins[2][b]++;
    }
  }
  ctx.putImageData(image, 0, 0);
  if (scope !== 'Histogram') return;
  ctx.globalCompositeOperation = 'lighter';
  bins.forEach((bin, c) => {
    // One flat colour would hide everything else, so ignore the tallest bars.
    const top = [...bin].sort((a, b) => b - a)[6] || 1;
    ctx.fillStyle = ['#a33', '#3a3', '#44c'][c];
    for (let i = 0; i < 256; i++) {
      const h = Math.min(1, bin[i] / top) * height;
      ctx.fillRect((i / 256) * width, height - h, width / 256 + 0.5, h);
    }
  });
  ctx.globalCompositeOperation = 'source-over';
}

const LEVELS = [1023, 896, 768, 640, 512, 384, 256, 128, 0];
/** Where the 75% primaries and their opposites land on the vectorscope. */
const TARGETS = ([['R', 1, 0, 0], ['Y', 1, 1, 0], ['G', 0, 1, 0], ['C', 0, 1, 1], ['B', 0, 0, 1], ['M', 1, 0, 1]] as const).map(
  ([name, r, g, b]) => ({
    name,
    x: 50 + 75 * (-0.1146 * r - 0.3854 * g + 0.5 * b),
    y: 50 - 75 * (0.5 * r - 0.4542 * g - 0.0458 * b),
  }),
);

export type OnPicture = (fn: (canvas: HTMLCanvasElement) => void) => () => void;

const viewer: OnPicture = (fn) => {
  const off = player.onDraw(fn);
  player.invalidate();
  return off;
};

/** Measures the viewer, or any other picture that reports when it is drawn. */
export function Scopes({ title, source = viewer }: { title?: ReactNode; source?: OnPicture }) {
  const [scope, setScope] = useState<Scope>('Parade');
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const small = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
    const ctx = ref.current!.getContext('2d')!;
    let last = 0;
    return source((canvas) => {
      // While playing, a few updates a second are enough to read.
      const now = performance.now();
      if (editor().playing && now - last < 90) return;
      last = now;
      small.drawImage(canvas, 0, 0, W, H);
      drawScope(ctx, scope, small.getImageData(0, 0, W, H).data);
    });
  }, [scope, source]);

  const vector = scope === 'Vectorscope';
  const tones = scope === 'Histogram';
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="panel-title pr-1.5">
        {title}
        <select aria-label="Scope" className="ml-auto h-5.5 bg-transparent text-bright" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          {SCOPES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className={`relative min-h-0 flex-1 bg-black p-2.5 ${vector ? '' : tones ? 'pb-6' : 'pl-12 pr-2'}`}>
        <div className="relative h-full w-full bg-black">
          <canvas
            ref={ref}
            // Sized to the samples, so that no gaps appear between columns.
            width={{ Parade: 384, Waveform: 256, Vectorscope: 160, Histogram: 256 }[scope]}
            height={vector ? 160 : 256}
            className={`absolute inset-0 h-full w-full ${vector ? 'object-contain' : ''}`}
          />
          {vector ? (
            <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 h-full w-full">
              <path d="M1 50H99M50 1V99M1 50a49 49 0 0 1 98 0a49 49 0 0 1-98 0" fill="none" stroke="#fff" strokeOpacity=".22" vectorEffect="non-scaling-stroke" />
              {TARGETS.map(({ name, x, y }) => (
                <g key={name}>
                  <path d={`M${x - 2} ${y - 2}h4v4h-4z`} fill="none" stroke="#fff" strokeOpacity=".5" vectorEffect="non-scaling-stroke" />
                  <text x={x + 3.5} y={y + 1.5} fontSize="5" fill="#b4b4ba">{name}</text>
                </g>
              ))}
            </svg>
          ) : (
            LEVELS.map((level, i) =>
              tones ? (
                <span key={level} className="pointer-events-none absolute inset-y-0 border-l border-[#d0a73a]/35" style={{ left: `${100 - i * 12.5}%` }}>
                  <span className={`absolute top-full pt-0.5 text-[10px] text-[#c9a545] tabular-nums ${i === 0 ? 'right-0' : i === 8 ? 'left-0' : '-translate-x-1/2'}`}>{level}</span>
                </span>
              ) : (
                <span key={level} className="pointer-events-none absolute inset-x-0 border-t border-[#d0a73a]/45" style={{ top: `${i * 12.5}%` }}>
                  <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] leading-none text-[#c9a545] tabular-nums">{level}</span>
                </span>
              ),
            )
          )}
        </div>
      </div>
    </div>
  );
}

const Fold = ({ title, open, onToggle }: { title: string; open: boolean; onToggle(): void }) => (
  <h3 className="-ml-0.5 font-semibold"><button aria-expanded={open} onClick={onToggle}>{title}</button></h3>
);

/** All grading controls in one column, for the Photo page. */
export function GradePanel({ picture, source, ...props }: GradeEditor & { picture: Picture | null; source: OnPicture }) {
  const { grade, edit } = props;
  const wheels = [grade.lift, grade.gamma, grade.gain, grade.offset];
  const { lift, gamma, gain, offset } = NEUTRAL;
  const [scopes, setScopes] = useState(true);
  const [curves, setCurves] = useState(true);
  return (
    <>
      <div className={`overflow-hidden border-b border-line ${scopes ? 'h-44' : 'h-6'}`}>
        <Scopes title={<Fold title="Scopes" open={scopes} onToggle={() => setScopes(!scopes)} />} source={source} />
      </div>
      <Section title="Adjust"><Adjustments {...props} /></Section>
      <Section
        title="Color wheels"
        actions={<Reset label="color wheels" disabled={wheels.flat().every((v) => !v)} onClick={() => editor().commit(edit({ lift, gamma, gain, offset }))} />}
      >
        <Wheels stacked {...props} />
      </Section>
      <div className={`overflow-hidden border-b border-line ${curves ? 'h-64' : 'h-6'}`}>
        <Curves title={<Fold title="Curves" open={curves} onToggle={() => setCurves(!curves)} />} picture={picture} {...props} />
      </div>
      <Section title="Looks"><Looks picture={picture} {...props} /></Section>
      <Section title="Saved grades" actions={<SaveGrade grade={grade} />}><SavedGrades picture={picture} {...props} /></Section>
    </>
  );
}
