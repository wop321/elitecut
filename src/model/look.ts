import type { CurvePoint, Effect, EffectType, Grade, Keyframe, Transform, Us } from './types';

const line = (): CurvePoint[] => [
  [0, 0],
  [1, 1],
];

export const neutralGrade = (): Grade => ({
  lift: [0, 0, 0, 0],
  gamma: [0, 0, 0, 0],
  gain: [0, 0, 0, 0],
  offset: [0, 0, 0, 0],
  contrast: 1,
  pivot: 0.435,
  saturation: 1,
  hue: 0,
  temperature: 0,
  tint: 0,
  curves: { y: line(), r: line(), g: line(), b: line() },
});

const NEUTRAL = JSON.stringify({ ...neutralGrade(), pivot: 0 });

/** Pivot alone changes nothing, so it does not count. */
export const isNeutral = (g?: Grade) => !g || JSON.stringify({ ...g, pivot: 0 }) === NEUTRAL;

export const LOOKS: [name: string, grade: Partial<Grade>][] = [
  ['Warm Evening', { temperature: 0.35, tint: 0.05, contrast: 1.08, saturation: 1.1 }],
  ['Cold Morning', { temperature: -0.35, contrast: 1.05, saturation: 0.85 }],
  ['Black & White', { saturation: 0, contrast: 1.15 }],
  ['Faded', { lift: [0.02, 0.02, 0.05, 0.08], contrast: 0.88, saturation: 0.75 }],
  ['Punch', { contrast: 1.25, saturation: 1.3 }],
  ['Split Tone', { lift: [-0.04, 0.01, 0.06, 0], gain: [0.08, 0.02, -0.08, 0], contrast: 1.1 }],
];

/**
 * Samples a smooth curve through the points at `size` even steps. The curve is
 * monotone between points, so it never overshoots them.
 */
export function sampleCurve(points: CurvePoint[], size = 256): Float32Array {
  const n = points.length;
  const slope = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0] || 1e-6));
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const out = new Float32Array(size);
  let k = 0;
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1);
    while (k < n - 2 && x > points[k + 1][0]) k++;
    const [x0, y0] = points[k];
    const [x1, y1] = points[k + 1];
    const h = x1 - x0 || 1e-6;
    const t = (x - x0) / h;
    let y: number;
    if (t <= 0) y = y0;
    else if (t >= 1) y = y1;
    else {
      const t2 = t * t;
      const t3 = t2 * t;
      y =
        (2 * t3 - 3 * t2 + 1) * y0 +
        (t3 - 2 * t2 + t) * h * tangent[k] +
        (3 * t2 - 2 * t3) * y1 +
        (t3 - t2) * h * tangent[k + 1];
    }
    out[i] = Math.max(0, Math.min(1, y));
  }
  return out;
}

export interface Param {
  key: string;
  name: string;
  min: number;
  max: number;
  value: number;
}

const p = (key: string, name: string, value: number, max = 100, min = 0): Param => ({
  key,
  name,
  min,
  max,
  value,
});

export const EFFECTS: Record<EffectType, { name: string; params: Param[]; color?: string }> = {
  crop: { name: 'Crop', params: [p('left', 'Left', 10), p('right', 'Right', 10), p('top', 'Top', 0), p('bottom', 'Bottom', 0), p('soft', 'Softness', 0)] },
  blur: { name: 'Blur', params: [p('radius', 'Radius', 20)] },
  glow: { name: 'Glow', params: [p('threshold', 'Threshold', 60), p('radius', 'Radius', 30), p('amount', 'Amount', 60)] },
  sharpen: { name: 'Sharpen', params: [p('amount', 'Amount', 40)] },
  pixelate: { name: 'Pixelate', params: [p('size', 'Size', 20, 100, 1)] },
  split: { name: 'RGB Split', params: [p('amount', 'Amount', 15), p('angle', 'Angle', 0, 360)] },
  grain: { name: 'Film Grain', params: [p('amount', 'Amount', 25), p('size', 'Size', 20, 100, 1)] },
  vignette: { name: 'Vignette', params: [p('amount', 'Amount', 60), p('size', 'Size', 50), p('soft', 'Softness', 60)] },
  mirror: { name: 'Mirror', params: [p('flip', 'Flip across', 1, 1), p('flop', 'Flip down', 0, 1)] },
  key: { name: 'Chroma Key', color: '#00c800', params: [p('range', 'Range', 30), p('soft', 'Softness', 15), p('spill', 'Remove spill', 60)] },
};

export function createEffect(type: EffectType): Effect {
  const { params, color } = EFFECTS[type];
  return {
    id: crypto.randomUUID(),
    type,
    enabled: true,
    params: Object.fromEntries(params.map((q) => [q.key, q.value])),
    ...(color && { color }),
  };
}

/** The transform at a time on the clip's source clock, eased between keyframes. */
export function transformAt(base: Transform, keys: Keyframe[] | undefined, time: Us): Transform {
  if (!keys?.length) return base;
  const next = keys.findIndex((k) => k.time > time);
  if (next === 0) return keys[0].transform;
  if (next < 0) return keys.at(-1)!.transform;
  const a = keys[next - 1];
  const b = keys[next];
  const t = (time - a.time) / (b.time - a.time);
  const e = t * t * (3 - 2 * t);
  const blend = (from: number, to: number) => from + (to - from) * e;
  const mix = (k: 'x' | 'y' | 'scale' | 'opacity') => blend(a.transform[k], b.transform[k]);
  const height = (q: Transform) => q.scaleY ?? q.scale;
  const linked = a.transform.scaleY === undefined && b.transform.scaleY === undefined;
  return {
    x: mix('x'),
    y: mix('y'),
    scale: mix('scale'),
    opacity: mix('opacity'),
    ...(!linked && { scaleY: blend(height(a.transform), height(b.transform)) }),
    ...((a.transform.rotation || b.transform.rotation) && {
      rotation: blend(a.transform.rotation ?? 0, b.transform.rotation ?? 0),
    }),
  };
}
