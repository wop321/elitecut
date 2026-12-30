import type {
  AnimateType,
  FinishType,
  Knobs,
  LiveType,
  MotionTiming,
  TextMotion,
  TextOrder,
  TextScope,
  TextSpan,
  TextStyle,
} from './types';

export type Knob = { key: string; name: string } & (
  | { value: number; min: number; max: number; step: number }
  | { value: string; options: [value: string, name: string][] }
  | { value: string; color: true }
  | { value: boolean }
);

export interface Definition {
  name: string;
  knobs: Knob[];
}

const num = (key: string, name: string, value: number, min: number, max: number, step = max - min > 20 ? 1 : 0.01): Knob => ({
  key, name, value, min, max, step,
});
const pick = (key: string, name: string, ...options: [string, string][]): Knob => ({ key, name, value: options[0][0], options });
const color = (key: string, name: string, value: string): Knob => ({ key, name, value, color: true });
const flag = (key: string, name: string, value = false): Knob => ({ key, name, value });

const DIRECTIONS = pick('direction', 'Direction', ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right'], ['random', 'Random']);

/** How letters come in and go out. Sizes are fractions of the letter size unless noted. */
export const ANIMATE: Record<AnimateType, Definition> = {
  fade: { name: 'Fade', knobs: [] },
  slide: { name: 'Slide', knobs: [num('distance', 'Distance', 0.05, 0, 1), DIRECTIONS] },
  zoom: { name: 'Zoom', knobs: [num('from', 'From', 0, 0, 4)] },
  rotate: { name: 'Rotate', knobs: [num('angle', 'Angle', 45, -360, 360), pick('pivot', 'Around', ['center', 'Center'], ['base', 'Baseline'])] },
  flip: { name: '3D Flip', knobs: [num('angle', 'Angle', 90, -180, 180), pick('axis', 'Axis', ['x', 'Top to bottom'], ['y', 'Side to side'])] },
  stretch: { name: 'Stretch', knobs: [num('amount', 'Amount', 1.5, 0, 4), pick('way', 'Way', ['tall', 'Tall'], ['wide', 'Wide'])] },
  spacing: { name: 'Letter Spacing', knobs: [num('amount', 'Amount', 0.5, -1, 3)] },
  blur: { name: 'Blur', knobs: [num('amount', 'Amount', 0.25, 0, 1)] },
  glow: { name: 'Glow Reveal', knobs: [num('strength', 'Strength', 0.8, 0, 1), num('size', 'Size', 0.5, 0, 2), color('color', 'Color', '#ffd9a0')] },
  color: { name: 'Color', knobs: [color('color', 'Color', '#e5483d')] },
  spotlight: { name: 'Spotlight', knobs: [num('size', 'Size', 1.2, 0.2, 4), num('soft', 'Softness', 0.6, 0, 1), num('dim', 'Around it', 0, 0, 1)] },
  flicker: { name: 'Flicker', knobs: [num('rate', 'Rate', 16, 2, 60, 1), num('depth', 'Depth', 0.9, 0, 1)] },
  echo: { name: 'Echo', knobs: [num('copies', 'Copies', 4, 1, 10, 1), num('spacing', 'Spacing (s)', 0.05, 0.01, 0.3), num('fade', 'Fade', 0.5, 0.1, 0.95)] },
  typewriter: {
    name: 'Typewriter',
    knobs: [
      flag('out', 'Typewriter out'),
      flag('cursor', 'Cursor', true),
      num('blink', 'Cursor blink rate', 2, 0, 8),
      num('gap', 'Cursor gap', 0.08, 0, 1),
      pick('by', 'Type by', ['letter', 'Letter'], ['word', 'Word']),
      pick('cadence', 'Cadence', ['even', 'Even'], ['natural', 'Natural']),
    ],
  },
  caret: { name: 'Text Cursor', knobs: [color('color', 'Color', '#e5483d'), num('width', 'Width', 0.06, 0.01, 0.6), num('blink', 'Blink rate', 2, 0, 8), num('gap', 'Gap', 0.08, 0, 1)] },
  draw: {
    name: 'Draw On',
    knobs: [
      pick('order', 'Order', ['together', 'All at once'], ['single', 'One by one']),
      pick('style', 'Style', ['brush', 'Brush'], ['outline', 'Outline']),
      num('width', 'Pen width', 0.3, 0.01, 0.8),
    ],
  },
  box: {
    name: 'Box Reveal',
    knobs: [
      pick('style', 'Box style', ['static', 'Static'], ['wipe', 'Wipe']),
      num('padding', 'Padding', 0.04, 0, 0.5),
      num('round', 'Roundness', 0, 0, 1),
      num('time', 'Box time', 0.3, 0.05, 0.95),
      color('color', 'Box color', '#c46bfd'),
    ],
  },
  highlight: {
    name: 'Highlight',
    knobs: [color('color', 'Color', '#ffd400'), num('height', 'Height', 0.9, 0.05, 1.5), num('offset', 'Position', 0, -0.6, 0.6), num('padding', 'Padding', 0.1, 0, 0.6), num('round', 'Roundness', 0.1, 0, 1)],
  },
  slice: { name: 'Slice', knobs: [num('distance', 'Distance', 0.8, 0, 3), num('angle', 'Angle', 0, -90, 90)] },
  scramble: {
    name: 'Scramble',
    knobs: [num('rate', 'Rate', 20, 2, 60, 1), pick('from', 'Characters', ['letters', 'Letters'], ['numbers', 'Numbers'], ['symbols', 'Symbols'], ['binary', 'Binary'])],
  },
  erode: { name: 'Erode', knobs: [num('grain', 'Grain', 0.3, 0.05, 1)] },
  explode: { name: 'Explode', knobs: [num('distance', 'Distance', 0.35, 0, 1), num('spin', 'Spin', 180, 0, 720), num('seed', 'Seed', 1, 1, 100, 1)] },
  shatter: {
    name: 'Shatter',
    knobs: [num('pieces', 'Pieces', 12, 4, 40, 1), num('distance', 'Distance', 1.2, 0, 4), num('spin', 'Spin', 180, 0, 720), num('fall', 'Fall', 0.8, 0, 4), num('seed', 'Seed', 1, 1, 100, 1)],
  },
};

export const ANIMATE_GROUPS: [string, AnimateType[]][] = [
  ['Fade and Move', ['fade', 'slide', 'zoom', 'rotate', 'flip', 'stretch', 'spacing']],
  ['Color and Blur', ['blur', 'glow', 'color', 'spotlight', 'flicker', 'echo']],
  ['Write and Wipe', ['typewriter', 'caret', 'draw', 'box', 'highlight', 'slice', 'scramble', 'erode']],
  ['Explode and Shatter', ['explode', 'shatter']],
];

const speed = (value: number) => num('speed', 'Speed', value, 0.05, 10);

/** Motion that goes on for as long as the text is shown. */
export const LIVE: Record<LiveType, Definition> = {
  shake: { name: 'Shake', knobs: [num('amount', 'Amount', 0.06, 0, 0.5), speed(6)] },
  scale: { name: 'Scale', knobs: [num('amount', 'Amount', 0.08, 0, 1), speed(0.8)] },
  rotation: { name: 'Rotation', knobs: [num('amount', 'Amount', 6, 0, 180), speed(0.6)] },
  tilt: { name: '3D Tilt', knobs: [num('amount', 'Amount', 35, 0, 90), speed(0.5), pick('axis', 'Axis', ['y', 'Side to side'], ['x', 'Top to bottom'])] },
  sway: { name: 'Sway', knobs: [num('amount', 'Amount', 0.1, 0, 1), speed(0.6), pick('way', 'Way', ['down', 'Up and down'], ['across', 'Side to side'])] },
  stretch: { name: 'Stretch', knobs: [num('amount', 'Amount', 0.15, 0, 1), speed(0.8)] },
  color: { name: 'Color Motion', knobs: [pick('colors', 'Colors', ['two', 'Two colors'], ['rainbow', 'Rainbow']), color('a', 'From', '#ff5a3c'), color('b', 'To', '#ffd23c'), speed(0.5)] },
  drip: {
    name: 'Drip',
    knobs: [
      pick('on', 'Drip on', ['all', 'All letters'], ['some', 'Some letters']),
      num('length', 'Length', 0.7, 0, 3),
      num('count', 'Drips per letter', 2, 1, 6, 1),
      num('thickness', 'Thickness', 0.5, 0.1, 1),
      num('time', 'Drip time (s)', 1.5, 0.1, 8),
      flag('drops', 'Falling drops'),
      pick('start', 'Start', ['after', 'After'], ['with', 'With in']),
      num('seed', 'Seed', 1, 1, 100, 1),
    ],
  },
  shuffle: { name: 'Font Shuffle', knobs: [num('rate', 'Rate', 6, 1, 30, 1)] },
  dust: { name: 'Film Dust', knobs: [num('amount', 'Amount', 0.4, 0, 1), num('size', 'Size', 0.3, 0.05, 1), num('rate', 'Rate', 12, 0, 30, 1), num('seed', 'Seed', 1, 1, 100, 1)] },
  distress: {
    name: 'Distressed Text',
    knobs: [
      num('bleed', 'Bleed', 0.3, 0, 1),
      num('grit', 'Grit', 0.5, 0, 1),
      num('crunch', 'Crunch', 0.3, 0, 1),
      pick('edges', 'Edges', ['crisp', 'Crisp'], ['soft', 'Soft']),
      pick('way', 'Bleed direction', ['all', 'All'], ['sideways', 'Sideways'], ['vertical', 'Vertical']),
      num('band', 'Band width', 1, 0.05, 1),
      num('soft', 'Band softness', 1, 0, 1),
      num('angle', 'Band angle', 0, -90, 90),
      num('position', 'Band position', 0.5, 0, 1),
      pick('drift', 'Drift', ['off', 'Off'], ['right', 'Right'], ['left', 'Left']),
      num('speed', 'Drift speed', 0.25, 0, 2),
      flag('boil', 'Boil', true),
      num('rate', 'Boil rate', 8, 1, 30, 1),
      num('seed', 'Seed', 1, 1, 100, 1),
    ],
  },
  scribble: { name: 'Scribble', knobs: [num('wobble', 'Wobble', 35, 0, 100), num('grit', 'Edge grit', 20, 0, 100), num('rate', 'Frame rate', 6, 1, 30, 1), num('detail', 'Detail', 35, 0, 100)] },
  stopMotion: { name: 'Stop Motion', knobs: [num('frames', 'Amount', 4, 1, 15, 1)] },
};

export const FINISH: Record<FinishType, Definition> = {
  gradient: { name: 'Gradient', knobs: [color('a', 'Top', '#ffe9a8'), color('b', 'Middle', '#f2b632'), color('c', 'Bottom', '#b87410'), num('angle', 'Angle', 90, 0, 360)] },
  outline: { name: 'Outline', knobs: [color('color', 'Color', '#000000'), num('width', 'Width', 0.06, 0, 0.4), flag('hollow', 'Outline only')] },
  shadow: { name: 'Shadow', knobs: [color('color', 'Color', '#000000'), num('opacity', 'Opacity', 0.6, 0, 1), num('distance', 'Distance', 0.06, 0, 1), num('angle', 'Angle', 45, 0, 360), num('blur', 'Blur', 0.1, 0, 1)] },
  sweep: {
    name: 'Light Sweep',
    knobs: [
      num('count', 'Sweeps', 1, 1, 6, 1),
      num('spacing', 'Spacing', 0.3, 0.05, 1),
      num('intensity', 'Intensity', 0.5, 0, 1),
      num('angle', 'Angle', -40, -90, 90),
      num('width', 'Width', 0.2, 0.01, 1.5),
      num('soft', 'Soft edge', 0.5, 0, 1),
      num('position', 'Position', 0.5, 0, 1),
      num('glint', 'Glint', 0.4, 0, 1),
      num('speed', 'Moving speed', 0.4, 0, 3),
    ],
  },
  bevel: { name: 'Bevel', knobs: [num('depth', 'Depth', 0.45, 0, 1), num('soft', 'Softness', 0.4, 0, 1), num('angle', 'Angle', 50, 0, 360)] },
  glow: { name: 'Glow', knobs: [num('radius', 'Radius', 0.5, 0, 2), num('intensity', 'Intensity', 0.5, 0, 1), num('spread', 'Spread', 1.2, 0.5, 4), flag('own', 'Use the text color', true), color('color', 'Color', '#ffffff')] },
};

export const COUNTER: Definition = {
  name: 'Counter',
  knobs: [num('from', 'Count from', 0, -1e9, 1e9, 1), num('duration', 'Length (s)', 2, 0.1, 30), pick('easing', 'Easing', ['out', 'Ease out'], ['linear', 'Even'])],
};

/** One-click looks: which finishes are on, and their settings. */
export const LOOKS: Record<string, NonNullable<TextStyle['finish']>> = {
  Gold: {
    gradient: { on: true, a: '#ffe98f', b: '#ffc233', c: '#e08a14' },
    sweep: { on: true, intensity: 0.35, width: 0.3 },
    bevel: { on: true },
    glow: { on: true, own: false, color: '#ff9a1f', intensity: 0.45 },
  },
  Aqua: {
    gradient: { on: true, a: '#d8fbff', b: '#4fd6f2', c: '#1279c9' },
    sweep: { on: true, intensity: 0.4 },
    bevel: { on: true, depth: 0.35 },
    glow: { on: true, own: false, color: '#27b9ff', intensity: 0.45 },
  },
  Emerald: {
    gradient: { on: true, a: '#d5ffdf', b: '#35d07f', c: '#067a4a' },
    sweep: { on: true, intensity: 0.4 },
    bevel: { on: true, depth: 0.45 },
    glow: { on: true, own: false, color: '#19c46f', intensity: 0.4 },
  },
  Chrome: {
    gradient: { on: true, a: '#ffffff', b: '#8d97a6', c: '#eef2f7' },
    sweep: { on: true, count: 2, intensity: 0.6, width: 0.1, speed: 0.2 },
    bevel: { on: true, depth: 0.6, soft: 0.25 },
  },
  Ember: {
    gradient: { on: true, a: '#ffe27a', b: '#ff7a2f', c: '#c5162e' },
    glow: { on: true, own: false, color: '#ff4b1f', intensity: 0.6, radius: 0.7 },
  },
  Violet: {
    gradient: { on: true, a: '#ffc6f4', b: '#b46bff', c: '#5a35e6' },
    bevel: { on: true, depth: 0.3 },
    glow: { on: true, own: false, color: '#8f4dff', intensity: 0.5 },
  },
};

export const FONTS: [css: string, name: string][] = [
  ['Segoe UI, system-ui, sans-serif', 'Sans'],
  ['Georgia, serif', 'Serif'],
  ['Impact, "Arial Narrow Bold", sans-serif', 'Impact'],
  ['Consolas, monospace', 'Mono'],
  ['"Comic Sans MS", cursive', 'Comic'],
  ['Arial, Helvetica, sans-serif', 'Arial'],
  ['"Arial Black", Arial, sans-serif', 'Arial Black'],
  ['Bahnschrift, "DIN Alternate", sans-serif', 'Bahnschrift'],
  ['"Segoe Print", "Bradley Hand", cursive', 'Handwritten'],
  ['"Segoe Script", "Snell Roundhand", cursive', 'Script'],
  ['"Ink Free", "Segoe Print", cursive', 'Ink'],
  ['"Courier New", Courier, monospace', 'Courier'],
  ['"Times New Roman", Times, serif', 'Times'],
  ['"Trebuchet MS", sans-serif', 'Trebuchet'],
  ['Verdana, sans-serif', 'Verdana'],
  ['"Palatino Linotype", Palatino, serif', 'Palatino'],
];

/** All settings of something, with the usual values filled in, or null when it is off. */
export function settingsOf(definition: Definition, stored: Knobs | undefined): Knobs | null {
  if (!stored?.on) return null;
  return { ...usual(definition), ...stored };
}
export const usual = ({ knobs }: Definition): Knobs => Object.fromEntries(knobs.map((k) => [k.key, k.value]));

export const defaultMotion = (): TextMotion => ({
  in: true,
  out: true,
  timing: { duration: 0.6, delay: 0, between: 0.04, scope: 'letter', easing: 'out' },
  order: 'auto',
  invertOut: false,
  fit: true,
  effects: {},
  live: {},
});

const isOn = (group?: Partial<Record<string, Knobs>>) => !!group && Object.values(group).some((k) => k?.on);
export const hasEffects = (m?: TextMotion) => !!m && (m.in || m.out) && (isOn(m.effects) || isOn(m.outEffects));
export const hasLive = (m?: TextMotion) => isOn(m?.live);

export const outTimingOf = (m: TextMotion): MotionTiming => ({ ...m.timing, ...m.outTiming });

/** Keeps styled parts on the same words when the content is edited. */
export function moveSpans(before: string, after: string, spans: TextSpan[] | undefined): TextSpan[] | undefined {
  if (!spans?.length) return undefined;
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < shorter - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  const [oldEnd, newEnd] = [before.length - tail, after.length - tail];
  const move = (at: number, end: boolean) =>
    at < head || (at === head && end) ? at : at >= oldEnd ? at + newEnd - oldEnd : end ? newEnd : head;
  const moved = spans.map((s) => ({ ...s, from: move(s.from, false), to: move(s.to, true) })).filter((s) => s.to > s.from);
  return moved.length ? moved : undefined;
}

/** Gives characters `from` to `to` their own look. An undefined value goes back to the look of the rest. */
export function styleSpan(spans: TextSpan[] | undefined, from: number, to: number, patch: Partial<TextSpan>): TextSpan[] | undefined {
  const cuts = [...new Set([from, to, ...(spans ?? []).flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
  const next: TextSpan[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const [a, b] = [cuts[i - 1], cuts[i]];
    const { from: _f, to: _t, ...look } = spans?.findLast((s) => s.from <= a && b <= s.to) ?? { from: a, to: b };
    const all = a >= from && b <= to ? { ...look, ...patch } : look;
    const kept = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
    if (!Object.keys(kept).length) continue;
    const last = next.at(-1);
    const { from: _a, to: end, ...lastLook } = last ?? { from: 0, to: -1 };
    if (last && end === a && JSON.stringify(lastLook) === JSON.stringify(kept)) last.to = b;
    else next.push({ ...kept, from: a, to: b });
  }
  return next.length ? next : undefined;
}

/** Splits a number written in text from what is around it. */
const NUMBER = /\d+(?::\d{2})+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?|\d+(?:[.,]\d+)?/;

/** The text with its first number part of the way from `from`, written the same way. */
export function countTo(content: string, from: number, progress: number): string {
  if (progress >= 1) return content;
  return content.replace(NUMBER, (goal) => {
    if (goal.includes(':')) {
      const parts = goal.split(':');
      const total = Math.round(from + (parts.reduce((sum, p) => sum * 60 + +p, 0) - from) * progress);
      let rest = Math.abs(total);
      const shown = parts.map(() => 0);
      for (let i = parts.length - 1; i > 0; i--) [shown[i], rest] = [rest % 60, Math.floor(rest / 60)];
      shown[0] = rest;
      return (total < 0 ? '-' : '') + shown.map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join(':');
    }
    const many = (s: string) => goal.split(s).length > 2;
    const thousands = many('.') ? '.' : /^\d{1,3}(,\d{3})+(\.|$)/.test(goal) ? ',' : '';
    const point = thousands === '.' ? ',' : thousands === ',' ? '.' : goal.includes(',') ? ',' : '.';
    const [whole, decimals = ''] = goal.split(point);
    const end = Number(`${whole.replaceAll(thousands || ' ', '')}.${decimals || 0}`);
    const [w, d] = Math.abs(from + (end - from) * progress).toFixed(decimals.length).split('.');
    const grouped = thousands ? w.replace(/\B(?=(\d{3})+$)/g, thousands) : w;
    return (from + (end - from) * progress < 0 ? '-' : '') + grouped + (d ? point + d : '');
  });
}

export const ORDERS: [TextOrder, string][] = [
  ['auto', 'Auto'],
  ['reverse', 'Last to first'],
  ['center', 'From the center'],
  ['edges', 'From the edges'],
  ['random', 'Random'],
];
export const SCOPES: [TextScope, string][] = [
  ['letter', 'Letter'],
  ['word', 'Word'],
  ['line', 'Line'],
];
