import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { player } from '../engine/player';
import { LOOKS, neutralGrade, sampleCurve } from '../model/look';
import type { CurvePoint, Grade, Project, Wheel } from '../model/types';
import { editor } from '../state/store';
import { Tool } from './controls';
import { Section, Slider, useGesture } from './Inspector';

export interface GradeEditor {
  grade: Grade;
  /** Returns an edit that changes the grade. */
  edit(patch: Partial<Grade>): (p: Project) => Project;
}

// --- Wheels ---

/** Unit directions of red, green and blue on the wheel, red at the top left. */
const AXES = [110, 230, 350].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a), -Math.sin(a)];
});

function ColorWheel({ name, value, range, onEdit }: {
  name: string;
  value: Wheel;
  /** Amount at the rim. */
  range: number;
  onEdit(value: Wheel): (p: Project) => Project;
}) {
  const { begin, end, apply } = useGesture();
  const x = ((2 / 3) * AXES.reduce((n, [ax], i) => n + value[i] * ax, 0)) / range;
  const y = ((2 / 3) * AXES.reduce((n, [, ay], i) => n + value[i] * ay, 0)) / range;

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

  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5">
      <div className="flex w-full items-center justify-between">
        <span className="text-bright">{name}</span>
        <button className="text-xs text-dim hover:text-bright" onClick={() => apply(onEdit([0, 0, 0, 0]))}>
          Reset
        </button>
      </div>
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
        className="relative aspect-square w-full max-w-36 cursor-crosshair touch-none rounded-full p-1.5"
        style={{ background: 'conic-gradient(from -20deg, #d55, #c5c, #55d, #5cc, #5c5, #cc5, #d55)' }}
      >
        <div className="h-full w-full rounded-full bg-[radial-gradient(#3a3a41,#1d1d21)]" />
        <div
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
          style={{ left: `${50 + x * 46}%`, top: `${50 + y * 46}%` }}
        />
      </div>
      <input
        type="range"
        aria-label={`${name} brightness`}
        className="w-full max-w-36"
        min={-range}
        max={range}
        step={range / 200}
        value={value[3]}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => apply(onEdit([value[0], value[1], value[2], 0]))}
        onChange={(e) => apply(onEdit([value[0], value[1], value[2], e.target.valueAsNumber]))}
      />
      <div className="flex w-full max-w-36 justify-between text-[11px] tabular-nums">
        {['text-[#ff8a80]', 'text-[#8fd694]', 'text-[#8ab4ff]'].map((color, i) => (
          <span key={color} className={color}>{(value[i] + value[3]).toFixed(2)}</span>
        ))}
      </div>
    </div>
  );
}

export function Wheels({ grade, edit }: GradeEditor) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] justify-items-center gap-4 p-3">
      <ColorWheel name="Lift" value={grade.lift} range={0.3} onEdit={(lift) => edit({ lift })} />
      <ColorWheel name="Gamma" value={grade.gamma} range={0.6} onEdit={(gamma) => edit({ gamma })} />
      <ColorWheel name="Gain" value={grade.gain} range={0.8} onEdit={(gain) => edit({ gain })} />
      <ColorWheel name="Offset" value={grade.offset} range={0.3} onEdit={(offset) => edit({ offset })} />
    </div>
  );
}

// --- Sliders and looks ---

export function Adjustments({ grade: g, edit }: GradeEditor) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-6 gap-y-2 px-3 py-2">
      <Slider label="Temp" value={g.temperature * 100} min={-100} max={100} unit="" reset={0} onEdit={(v) => edit({ temperature: v / 100 })} />
      <Slider label="Tint" value={g.tint * 100} min={-100} max={100} unit="" reset={0} onEdit={(v) => edit({ tint: v / 100 })} />
      <Slider label="Contrast" value={g.contrast * 100} min={0} max={200} reset={100} onEdit={(v) => edit({ contrast: v / 100 })} />
      <Slider label="Pivot" value={g.pivot * 100} min={0} max={100} reset={43.5} onEdit={(v) => edit({ pivot: v / 100 })} />
      <Slider label="Saturation" value={g.saturation * 100} min={0} max={200} reset={100} onEdit={(v) => edit({ saturation: v / 100 })} />
      <Slider label="Hue" value={g.hue} min={-180} max={180} unit="°" reset={0} onEdit={(v) => edit({ hue: v })} />
    </div>
  );
}

export function Looks({ edit }: GradeEditor) {
  return (
    <ul className="p-1.5">
      <li>
        <button className="w-full rounded-sm px-2 py-1.5 text-left hover:bg-raised hover:text-bright" onClick={() => editor().commit(edit(neutralGrade()))}>
          None
        </button>
      </li>
      {LOOKS.map(([name, look]) => (
        <li key={name}>
          <button
            className="w-full rounded-sm px-2 py-1.5 text-left hover:bg-raised hover:text-bright"
            onClick={() => editor().commit(edit({ ...neutralGrade(), ...look }))}
          >
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}

// --- Curves ---

const CHANNELS = [
  ['y', 'All', '#e8e8ec'],
  ['r', 'Red', '#ff6b5e'],
  ['g', 'Green', '#6fcf76'],
  ['b', 'Blue', '#6ea8ff'],
] as const;

export function Curves({ grade, edit }: GradeEditor) {
  const [channel, setChannel] = useState<'y' | 'r' | 'g' | 'b'>('y');
  const { begin, end, apply } = useGesture();
  const points = grade.curves[channel];
  const color = CHANNELS.find(([id]) => id === channel)![2];
  const update = (next: CurvePoint[]) => edit({ curves: { ...grade.curves, [channel]: next } });
  const path = Array.from(sampleCurve(points, 65), (y, i) => `${i ? 'L' : 'M'}${(i / 64) * 100} ${(1 - y) * 100}`).join('');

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
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center gap-1">
        {CHANNELS.map(([id, name, tint]) => (
          <button
            key={id}
            aria-pressed={channel === id}
            onClick={() => setChannel(id)}
            className={`rounded-sm px-2 py-0.5 ${channel === id ? 'bg-raised' : ''}`}
            style={{ color: tint }}
          >
            {name}
          </button>
        ))}
        <button className="ml-auto text-xs text-dim hover:text-bright" onClick={() => apply(update([[0, 0], [1, 1]]))}>
          Reset
        </button>
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${channel} curve. Click to add a point, drag to move it, double-click to remove it.`}
        className="min-h-0 w-full flex-1 cursor-crosshair touch-none border border-black bg-well"
        onPointerDown={press}
        onDoubleClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - rect.left) / rect.width;
          const i = points.findIndex(([px], k) => k > 0 && k < points.length - 1 && Math.abs(px - x) < 0.06);
          if (i > 0) apply(update(points.filter((_, k) => k !== i)));
        }}
      >
        <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" stroke="#33333a" fill="none" vectorEffect="non-scaling-stroke" />
        <path d={path} stroke={color} strokeWidth="1.500" fill="none" vectorEffect="non-scaling-stroke" />
        {points.map(([x, y], i) => (
          // A zero-length round line stays circular when the box is stretched.
          <path key={i} d={`M${x * 100} ${(1 - y) * 100}h0`} stroke={color} strokeWidth="9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  );
}

// --- Scopes ---

const SCOPES = ['Parade', 'Waveform', 'Vectorscope', 'Histogram'] as const;
type Scope = (typeof SCOPES)[number];
const W = 192;
const H = 108;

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
      plot(column * third, y(r), 70, 12, 12);
      plot(third + column * third, y(g), 12, 70, 12);
      plot(2 * third + column * third, y(b), 20, 30, 90);
    } else if (scope === 'Waveform') {
      plot(column * width, y(0.2126 * r + 0.7152 * g + 0.0722 * b), 45, 50, 45);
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
  ctx.strokeStyle = 'rgba(255,255,255,.14)';
  ctx.beginPath();
  if (scope === 'Vectorscope') {
    const r = Math.min(width, height) / 2 - 1;
    ctx.arc(width / 2, height / 2, r, 0, 7);
    ctx.moveTo(width / 2 - r, height / 2);
    ctx.lineTo(width / 2 + r, height / 2);
    ctx.moveTo(width / 2, height / 2 - r);
    ctx.lineTo(width / 2, height / 2 + r);
  } else {
    for (let i = 1; i < 4; i++) {
      ctx.moveTo(0, (height * i) / 4);
      ctx.lineTo(width, (height * i) / 4);
    }
  }
  ctx.stroke();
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

export function Scopes() {
  const [scope, setScope] = useState<Scope>('Parade');
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const small = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
    const ctx = ref.current!.getContext('2d')!;
    let last = 0;
    const off = player.onDraw((canvas) => {
      // While playing, a few updates a second are enough to read.
      const now = performance.now();
      if (editor().playing && now - last < 90) return;
      last = now;
      small.drawImage(canvas, 0, 0, W, H);
      drawScope(ctx, scope, small.getImageData(0, 0, W, H).data);
    });
    player.invalidate();
    return off;
  }, [scope]);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <select aria-label="Scope" className="field self-start" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
        {SCOPES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <canvas ref={ref} width={384} height={216} className="min-h-0 w-full flex-1 border border-black bg-black" />
    </div>
  );
}

/** All grading controls in one column, for the Photo page. */
export function GradePanel(props: GradeEditor) {
  return (
    <>
      <Section title="Adjust"><Adjustments {...props} /></Section>
      <Section title="Color balance"><Wheels {...props} /></Section>
      <Section title="Curves"><div className="h-60"><Curves {...props} /></div></Section>
      <Section title="Looks"><Looks {...props} /></Section>
      <div className="flex justify-end p-2">
        <Tool icon="trash" label="Reset all adjustments" onClick={() => editor().commit(props.edit(neutralGrade()))} />
      </div>
    </>
  );
}
