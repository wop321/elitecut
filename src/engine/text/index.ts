import { ANIMATE, COUNTER, FINISH, LIVE, countTo, hasEffects, hasLive, outTimingOf, settingsOf, type Definition } from '../../model/text';
import type { AnimateType, Knobs, LiveType, MotionTiming, TextMotion, TextOrder, TextScope, TextStyle } from '../../model/types';
import { finest, floorOf, layoutText, spriteOf, unitsOf, type Layout, type Sprite, type Unit } from './layout';

type Context = OffscreenCanvasRenderingContext2D;

/** Where in a title's life to draw it, in seconds. */
export interface TextMoment {
  time: number;
  length: number;
  fps: number;
}

export interface TextPicture {
  /** The text box, in canvas pixels. */
  width: number;
  height: number;
  /** Letter size in pixels. */
  px: number;
  /** Room left and right, and above and below, for letters that leave the box. */
  margin: [across: number, down: number];
  /** Changes when the picture has to be drawn again. */
  key: string;
  draw(): OffscreenCanvas;
}

const TAU = Math.PI * 2;
const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
/** The same "random" number from 0 to 1 for the same input, so preview and export agree. */
const rand = (...seed: number[]) => {
  let h = 2166136261;
  for (const s of seed) h = Math.imul(h ^ (Math.round(s * 1000) | 0), 16777619) ^ (h >>> 13);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const spread = (...seed: number[]) => rand(...seed) * 2 - 1;
/** Moves smoothly between random points from -1 to 1. */
const drift = (t: number, ...seed: number[]) => {
  const i = Math.floor(t);
  const f = t - i;
  const e = f * f * (3 - 2 * f);
  return spread(i, ...seed) * (1 - e) + spread(i + 1, ...seed) * e;
};

function bezier([x1, y1, x2, y2]: [number, number, number, number], x: number) {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (at(x1, x2, mid) < x) low = mid;
    else high = mid;
  }
  return at(y1, y2, (low + high) / 2);
}

function ease(kind: MotionTiming['easing'], p: number, curve: TextMotion['curve']) {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  if (kind === 'linear') return p;
  if (kind === 'elastic') return 1 - 2 ** (-9 * p) * Math.cos(p * TAU * 1.75);
  if (kind === 'custom') return bezier(curve ?? [0.3, 0, 0.1, 1], p);
  return 1 - (1 - p) ** 4;
}

/** Turns positions into the order in which they move. */
function ranks(count: number, order: TextOrder, seed: number): number[] {
  const all = Array.from({ length: count }, (_, i) => i);
  if (order === 'reverse') return all.map((i) => count - 1 - i);
  if (order === 'center') return all.map((i) => Math.abs(i - (count - 1) / 2));
  if (order === 'edges') return all.map((i) => Math.min(i, count - 1 - i));
  if (order === 'random') {
    const mixed = [...all].sort((a, b) => rand(a, seed) - rand(b, seed));
    return all.map((i) => mixed.indexOf(i));
  }
  return all;
}

type Effects = Partial<Record<AnimateType, Knobs>>;
type Live = Partial<Record<LiveType, Knobs>>;

/** One way through: in, or out. */
interface Way {
  out: boolean;
  scope: TextScope;
  easing: MotionTiming['easing'];
  effects: Effects;
  /** When each letter, word or line starts, and for how long it moves. */
  starts: number[];
  duration: number;
  from: number;
  to: number;
  /** Seconds the text stays away before the clip ends. */
  rest: number;
  /** Middle of each letter, word or line. */
  pivots: { x: number; y: number; px: number; left: number; right: number; letter: number }[];
}

interface Plan {
  units: Unit[];
  ways: Way[];
  live: Live;
  liveDelay: number[];
  liveOffset: number;
  livePivots: Way['pivots'];
  liveScope: TextScope;
  /** Whether something moves for as long as the text is shown. */
  always: boolean;
  /** When the last drip has settled. */
  settled: number;
  blink: number;
}

/** Effects that leave a letter in view before its turn. */
const STAYS = new Set<AnimateType>(['color', 'spotlight', 'caret', 'highlight', 'spacing', 'echo']);

function knobsOf<T extends string>(definitions: Record<T, Definition>, stored: Partial<Record<T, Knobs>>) {
  const found: Partial<Record<T, Knobs>> = {};
  for (const type of Object.keys(stored) as T[]) {
    const s = settingsOf(definitions[type], stored[type]);
    if (s) found[type] = s;
  }
  return found;
}

const syncOf = (m: TextMotion) => (m.synced && m.sync?.length ? m.sync : undefined);

const plans = new WeakMap<Layout, Map<number, Plan>>();

function planOf(style: TextStyle, layout: Layout, length: number): Plan {
  let known = plans.get(layout);
  if (!known) plans.set(layout, (known = new Map()));
  let plan = known.get(length);
  if (!plan) known.set(length, (plan = makePlan(style.motion!, layout, length)));
  return plan;
}

function makePlan(motion: TextMotion, layout: Layout, length: number): Plan {
  const sync = syncOf(motion);
  const effects = knobsOf(ANIMATE, motion.effects);
  const outEffects = knobsOf(ANIMATE, { ...motion.effects, ...motion.outEffects });
  const live = knobsOf(LIVE, motion.live);
  const liveScope = motion.liveTiming?.scope ?? 'letter';
  /** Lists by letter, word or line number. Empty lines leave gaps. */
  const numbered = <T>(scope: TextScope, value: (u: Unit, i: number) => T) => {
    const list: T[] = [];
    unitsOf(layout.glyphs, scope).forEach((u, i) => (list[u[scope]] = value(u, i)));
    return list;
  };
  const pivotsOf = (scope: TextScope) => numbered(scope, (u) => ({ x: (u.left + u.right) / 2, y: u.y, px: u.px, left: u.left, right: u.right, letter: u.letter }));

  const makeWay = (out: boolean): Way => {
    const timing = out ? outTimingOf(motion) : motion.timing;
    const own = { ...(out ? outEffects : effects) };
    const typing = own.typewriter;
    if (out && typing && !typing.out) delete own.typewriter;
    const scope = own.typewriter ? (own.typewriter.by as TextScope) : timing.scope;
    const parts = unitsOf(layout.glyphs, scope);
    let order = motion.order;
    // Typed text is deleted from its end.
    if (out && motion.invertOut !== !!own.typewriter) order = ({ auto: 'reverse', reverse: 'auto', center: 'edges', edges: 'center', random: 'random' } as const)[order];
    const rank = ranks(parts.length, order, 7);
    const onlyTyped = own.typewriter && !(Object.keys(own) as AnimateType[]).some((t) => t !== 'typewriter' && !STAYS.has(t));
    // On the way out, the delay is the time from the last letter to the end of the clip.
    const delay = out ? 0 : timing.delay;
    let duration = onlyTyped ? 0.001 : Math.max(0.001, timing.duration);
    let between = timing.between;
    if (own.draw?.order === 'single' && parts.length) {
      // The same total time, shared out one after the other.
      duration = between = (duration + between * (parts.length - 1)) / parts.length;
    }
    let starts = rank.map((r) => delay + r * between);
    if (own.typewriter?.cadence === 'natural') {
      const text = [...parts.keys()].sort((a, b) => rank[a] - rank[b]);
      let at = delay;
      for (const [i, part] of text.entries()) {
        starts[part] = at;
        const next = parts[text[i + 1]];
        const pause = next && next.word !== parts[part].word ? 1.7 : 0;
        const stop = /[.,!?;:…]$/.test(parts[part].glyphs.at(-1)!.text) ? 2.5 : 0;
        at += between * (0.45 + rand(i, 3) * 1.1 + pause + stop);
      }
    }
    if (!out && sync) {
      const seen = new Map<number, number>();
      starts = parts.map((u) => {
        const n = seen.get(u.word) ?? 0;
        seen.set(u.word, n + 1);
        return (sync[u.word] ?? Infinity) + n * (scope === 'letter' ? between : 0);
      });
    }
    const last = Math.max(0, ...starts.filter(Number.isFinite)) + duration;
    return { out, scope, easing: timing.easing, effects: own, starts: numbered(scope, (_, i) => starts[i]), duration, from: 0, to: last, rest: out ? timing.delay : 0, pivots: pivotsOf(scope) };
  };

  const ways: Way[] = [];
  if (motion.in && (Object.keys(effects).length || sync)) ways.push(makeWay(false));
  if (motion.out && Object.keys(outEffects).length) {
    const way = makeWay(true);
    if (Object.keys(way.effects).length) ways.push(way);
  }
  const total = ways.reduce((sum, w) => sum + w.to + w.rest, 0);
  const squeeze = motion.fit && total > length && total > 0 && !sync ? length / total : 1;
  for (const w of ways) {
    w.starts = w.starts.map((s) => s * squeeze);
    w.duration *= squeeze;
    w.to *= squeeze;
    if (!w.out) continue;
    const end = length - w.rest * squeeze;
    w.from = end - w.to;
    w.starts = w.starts.map((s) => s + w.from);
    w.to = end;
  }

  const alive = (['shake', 'scale', 'rotation', 'tilt', 'sway', 'stretch', 'color', 'shuffle'] as const).some((t) => live[t]);
  const units = unitsOf(layout.glyphs, finest('line', ...(alive ? [liveScope] : []), ...ways.map((w) => w.scope), ...(live.drip || live.shuffle ? (['letter'] as const) : [])));
  const lead = ways.find((w) => !w.out);
  const drip = live.drip;
  const { between = 0.08, order = 'auto', offset = 0, seed } = motion.liveTiming ?? {};
  const livePivots = pivotsOf(liveScope);
  const liveRanks = ranks(unitsOf(layout.glyphs, liveScope).length, order, 3);
  const echo = lead?.effects.echo;
  const typed = effects.typewriter?.cursor ? effects.typewriter : effects.caret;
  return {
    units,
    ways,
    live,
    liveScope,
    livePivots,
    liveDelay: numbered(liveScope, (_, i) => -liveRanks[i] * between + (seed ? rand(i, seed) * 20 : 0)),
    liveOffset: offset,
    always: alive || !!drip?.drops,
    settled: Math.max((lead?.to ?? 0) + (echo ? (echo.copies as number) * (echo.spacing as number) : 0), drip ? (lead?.to ?? 0) + (drip.time as number) * 1.6 : 0),
    blink: typed ? (typed.blink as number) : 0,
  };
}

// --- What a letter looks like at one moment ---

interface Pose {
  /** Whether it is shown at all. */
  seen: boolean;
  alpha: number;
  /** Turns points of the text box into where they are drawn. */
  matrix: DOMMatrix;
  flipX: number;
  flipY: number;
  blur: number;
  glow: number;
  glowColor: string;
  glowSize: number;
  tints: [color: string, amount: number][];
  /** 0 to 1: how much of each of these is left to undo. */
  erode: number;
  grain: number;
  slice?: { away: number; angle: number; side: number };
  shatter?: { away: number; s: Knobs };
  draw?: { done: number; s: Knobs };
  /** The box is as wide as all that comes in together, and drawn once. */
  box?: { done: number; s: Knobs; left: number; right: number; first: boolean };
  scramble?: Knobs;
}

const WAYS: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

/** How far along each unit is: 0 before it comes in and after it is gone, 1 in between. */
const presence = (w: Way, index: number, t: number) => {
  const p = clamp((t - w.starts[index]) / w.duration);
  return w.out ? 1 - p : p;
};

function poseOf(plan: Plan, motion: TextMotion, layout: Layout, unit: Unit, frameHeight: number, t: number): Pose {
  const pose: Pose = {
    seen: true, alpha: 1, matrix: new DOMMatrix(), flipX: 0, flipY: 0, blur: 0, glow: 0, glowColor: '#fff', glowSize: 0, tints: [], erode: 0, grain: 0,
  };
  const { matrix: m } = pose;
  const turn = (x: number, y: number, fn: () => void) => {
    m.translateSelf(x, y);
    fn();
    m.translateSelf(-x, -y);
  };

  const { live } = plan;
  const li = unit[plan.liveScope];
  const pivot = plan.livePivots[li];
  const lt = t + plan.liveOffset + (plan.liveDelay[li] ?? 0);
  if (live.shake) {
    const at = lt * (live.shake.speed as number);
    const by = (live.shake.amount as number) * pivot.px;
    m.translateSelf(drift(at, li, 1) * by, drift(at, li, 2) * by);
  }
  if (live.sway) {
    const by = Math.sin(lt * TAU * (live.sway.speed as number)) * (live.sway.amount as number) * pivot.px;
    m.translateSelf(live.sway.way === 'across' ? by : 0, live.sway.way === 'across' ? 0 : by);
  }
  if (live.scale || live.rotation || live.stretch) {
    turn(pivot.x, pivot.y, () => {
      if (live.rotation) m.rotateSelf(Math.sin(lt * TAU * (live.rotation.speed as number)) * (live.rotation.amount as number));
      if (live.scale) m.scaleSelf(1 + Math.sin(lt * TAU * (live.scale.speed as number)) * (live.scale.amount as number));
      if (live.stretch) {
        const by = Math.sin(lt * TAU * (live.stretch.speed as number)) * (live.stretch.amount as number);
        m.scaleSelf(Math.max(0.05, 1 - by), Math.max(0.05, 1 + by));
      }
    });
  }
  if (live.tilt) {
    const angle = Math.sin(lt * TAU * (live.tilt.speed as number)) * (live.tilt.amount as number);
    if (live.tilt.axis === 'x') pose.flipX += angle;
    else pose.flipY += angle;
  }
  if (live.color) {
    const at = lt * (live.color.speed as number);
    if (live.color.colors === 'rainbow') pose.tints.push([`hsl(${(((at * 360) % 360) + 360) % 360} 90% 62%)`, 1]);
    else pose.tints.push([live.color.a as string, 1], [live.color.b as string, 0.5 - Math.cos(at * TAU) / 2]);
  }

  for (const way of plan.ways) {
    const index = unit[way.scope];
    const p = presence(way, index, t);
    if (p >= 1) continue;
    const { effects: fx } = way;
    const waiting = p <= 0;
    if (waiting && (syncOf(motion) || (Object.keys(fx) as AnimateType[]).some((k) => !STAYS.has(k)))) {
      pose.seen = false;
      return pose;
    }
    const e = ease(way.easing, p, motion.curve);
    const away = 1 - e;
    const side = way.out ? -1 : 1;
    const { x, y, px } = way.pivots[index];
    const near = clamp(e);

    if (fx.fade) pose.alpha *= clamp(near * 1.2);
    if (fx.flicker) pose.alpha *= rand(Math.floor(t * (fx.flicker.rate as number)), index, 5) < p ? 1 : 1 - (fx.flicker.depth as number);
    if (fx.explode) {
      const angle = rand(index, 11, fx.explode.seed as number) * TAU;
      const by = away * (fx.explode.distance as number) * frameHeight * (0.5 + rand(index, 12, fx.explode.seed as number));
      m.translateSelf(Math.cos(angle) * by, Math.sin(angle) * by);
      turn(x, y, () => m.rotateSelf(away * (fx.explode!.spin as number) * spread(index, 13, fx.explode!.seed as number)));
      pose.alpha *= clamp(near * 2);
    }
    if (fx.slide) {
      const by = away * (fx.slide.distance as number) * frameHeight;
      const angle = rand(index, 21) * TAU;
      const [dx, dy] = WAYS[fx.slide.direction as string] ?? [Math.cos(angle), Math.sin(angle)];
      // Text that comes in moving up also leaves moving up.
      m.translateSelf(dx * by * -side, dy * by * -side);
    }
    if (fx.spacing) {
      const line = layout.lines[unit.line];
      m.translateSelf(((x - line.x - line.width / 2) / px) * (fx.spacing.amount as number) * px * 0.9 * away, 0);
    }
    const base = fx.rotate?.pivot === 'base' ? y + px * 0.35 : y;
    if (fx.rotate) turn(x, base, () => m.rotateSelf((fx.rotate!.angle as number) * away * side));
    if (fx.zoom) turn(x, y, () => m.scaleSelf(Math.max(0, 1 + ((fx.zoom!.from as number) - 1) * away)));
    if (fx.stretch) {
      const by = Math.max(0.02, 1 + (fx.stretch.amount as number) * away);
      turn(x, y, () => (fx.stretch!.way === 'wide' ? m.scaleSelf(by, 1 / Math.sqrt(by)) : m.scaleSelf(1 / Math.sqrt(by), by)));
    }
    if (fx.flip) {
      if (fx.flip.axis === 'x') pose.flipX += (fx.flip.angle as number) * away;
      else pose.flipY += (fx.flip.angle as number) * away;
    }
    if (fx.blur) pose.blur += clamp(away) * (fx.blur.amount as number) * px;
    if (fx.glow) {
      const strong = clamp(away) * (fx.glow.strength as number);
      pose.glow = Math.max(pose.glow, strong);
      pose.glowColor = fx.glow.color as string;
      pose.glowSize = (fx.glow.size as number) * px;
      pose.tints.push([pose.glowColor, strong]);
      pose.alpha *= clamp(near * 2.5);
    }
    if (fx.color) pose.tints.push([fx.color.color as string, clamp(away)]);
    if (fx.erode) [pose.erode, pose.grain] = [Math.max(pose.erode, 1 - p), fx.erode.grain as number];
    if (fx.slice) {
      pose.slice = { away: clamp(away) * (fx.slice.distance as number) * px, angle: ((fx.slice.angle as number) * Math.PI) / 180, side };
      pose.alpha *= clamp(near * 1.8);
    }
    if (fx.shatter) {
      pose.shatter = { away: clamp(away), s: fx.shatter };
      pose.alpha *= clamp(near * 3);
    }
    if (fx.draw) pose.draw = { done: p, s: fx.draw };
    if (fx.box) pose.box = { done: p, s: fx.box, left: way.pivots[index].left, right: way.pivots[index].right, first: way.pivots[index].letter === unit.letter };
    if (fx.scramble) pose.scramble = fx.scramble;
  }
  return pose;
}

// --- Drawing ---

const scratch: Context[] = [];
/** A cleared canvas for in-between results. */
function pad(index: number, width: number, height: number): Context {
  const ctx = (scratch[index] ??= new OffscreenCanvas(1, 1).getContext('2d')!);
  const { canvas } = ctx;
  if (canvas.width < width || canvas.height < height || canvas.width * canvas.height > width * height * 16) {
    canvas.width = Math.ceil(width * 1.1);
    canvas.height = Math.ceil(height * 1.1);
  } else {
    ctx.reset();
  }
  return ctx;
}

const NOISE = 256;
const holes: OffscreenCanvas[] = [];
let grains: Float32Array | undefined;
/** Specks that cover more of the tile the closer `amount` gets to 1. */
function holesOf(amount: number): OffscreenCanvas {
  const level = Math.round(clamp(amount) * 24);
  if (holes[level]) return holes[level];
  if (!grains) {
    grains = new Float32Array(NOISE * NOISE);
    for (const [cell, weight] of [[32, 0.4], [12.8, 0.35], [4, 0.25]]) {
      const n = Math.round(NOISE / cell);
      const at = (x: number, y: number) => rand(x % n, y % n, cell);
      for (let i = 0; i < grains.length; i++) {
        const [x, y] = [((i % NOISE) / NOISE) * n, (Math.floor(i / NOISE) / NOISE) * n];
        const [ix, iy] = [Math.floor(x), Math.floor(y)];
        const [fx, fy] = [x - ix, y - iy].map((f) => f * f * (3 - 2 * f));
        grains[i] += weight * ((at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy);
      }
    }
  }
  const canvas = new OffscreenCanvas(NOISE, NOISE);
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(NOISE, NOISE);
  const limit = 0.12 + (level / 24) * 0.78;
  for (let i = 0; i < grains.length; i++) image.data[i * 4 + 3] = clamp((limit - grains[i]) * 30 + 0.5) * 255;
  ctx.putImageData(image, 0, 0);
  return (holes[level] = canvas);
}

const CHARACTERS: Record<string, string> = {
  letters: 'ABCDEFGHJKLMNPRSTUVXYZabcdefhkmnoprstuvxz',
  numbers: '0123456789',
  symbols: '#%&$@*+=?!<>/{}[]',
  binary: '01',
};
const SHUFFLED = ['Georgia, serif', 'Impact, sans-serif', '"Courier New", monospace', '"Comic Sans MS", cursive', '"Arial Black", sans-serif', '"Times New Roman", serif', '"Trebuchet MS", sans-serif', 'Consolas, monospace'];

/** Draws a picture as if turned about its middle, nearer parts larger. */
function drawTurned(ctx: Context, from: OffscreenCanvas, w: number, h: number, cx: number, cy: number, x: number, y: number, turnX: number, turnY: number, px: number) {
  const across = Math.abs(turnY) >= Math.abs(turnX);
  const angle = ((across ? turnY : turnX) * Math.PI) / 180;
  const other = Math.cos(((across ? turnX : turnY) * Math.PI) / 180);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const size = across ? w : h;
  const middle = across ? cx - x : cy - y;
  const strips = Math.max(2, Math.min(24, Math.ceil(size / 6)));
  const eye = px * 4;
  const at = (s: number) => {
    const d = s - middle;
    const near = eye / Math.max(eye * 0.2, eye + d * sin);
    return { to: d * cos * near, near };
  };
  for (let i = 0; i < strips; i++) {
    const [s0, s1] = [(size * i) / strips, (size * (i + 1)) / strips];
    const [a, b] = [at(s0), at(s1)];
    const near = ((a.near + b.near) / 2) * other;
    const start = Math.min(a.to, b.to);
    const wide = Math.abs(b.to - a.to) + 0.6;
    if (across) ctx.drawImage(from, s0, 0, s1 - s0, h, cx + start, cy + (y - cy) * near, wide, h * near);
    else ctx.drawImage(from, 0, s0, w, s1 - s0, cx + (x - cx) * near, cy + start, w * near, wide);
  }
}

function drawPieces(ctx: Context, image: OffscreenCanvas, sprite: Sprite, unit: Unit, { away, s }: NonNullable<Pose['shatter']>) {
  const { x, y, width: w, height: h } = sprite;
  const cells = Math.max(2, (s.pieces as number) / 2);
  const cols = Math.max(1, Math.round(Math.sqrt((cells * w) / h)));
  const rows = Math.max(1, Math.round(cells / cols));
  const seed = s.seed as number;
  const corner = (i: number, j: number): [number, number] => [
    x + (w * (i + (i > 0 && i < cols ? spread(i, j, seed, 1) * 0.38 : 0))) / cols,
    y + (h * (j + (j > 0 && j < rows ? spread(i, j, seed, 2) * 0.38 : 0))) / rows,
  ];
  const [cx, cy] = [(unit.left + unit.right) / 2, unit.y];
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      for (const [k, piece] of (rand(i, j, seed, 3) < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]).entries()) {
        const mx = (piece[0][0] + piece[1][0] + piece[2][0]) / 3;
        const my = (piece[0][1] + piece[1][1] + piece[2][1]) / 3;
        const push = (s.distance as number) * unit.px * away * (0.4 + rand(i, j, k, seed, 4));
        const angle = Math.atan2(my - cy, mx - cx) + spread(i, j, k, seed, 5) * 0.8;
        ctx.save();
        ctx.translate(mx + Math.cos(angle) * push, my + Math.sin(angle) * push + (s.fall as number) * unit.px * away * away * 1.5);
        ctx.rotate(((spread(i, j, k, seed, 6) * (s.spin as number)) / 180) * Math.PI * away);
        ctx.translate(-mx, -my);
        ctx.beginPath();
        for (const [px, py] of piece) ctx.lineTo(px, py);
        ctx.clip();
        ctx.drawImage(image, 0, 0, w, h, x, y, w, h);
        ctx.restore();
      }
    }
  }
}

/** Strokes along the letters' outlines, up to `done`, seen only inside the letters when a brush is used. */
function drawnOn(sprite: Sprite, unit: Unit, { done, s }: NonNullable<Pose['draw']>, color: string): OffscreenCanvas {
  const { x, y, width: w, height: h } = sprite;
  const brush = s.style !== 'outline';
  const ctx = pad(1, w, h);
  ctx.save();
  ctx.translate(-x, -y);
  ctx.textBaseline = 'middle';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = brush ? '#000' : color;
  ctx.lineWidth = (s.width as number) * unit.px * (brush ? 1 : 0.15);
  const reach = clamp(done / 0.8);
  for (const g of unit.glyphs) {
    ctx.setLineDash([Math.max(0.01, reach * g.px * 5), 1e5]);
    ctx.font = g.font;
    ctx.strokeText(g.text, g.x, g.y);
  }
  ctx.restore();
  if (brush) {
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(sprite.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
  // The rest fills in once the pen is nearly done.
  ctx.globalAlpha = clamp((done - 0.7) / 0.3);
  ctx.drawImage(sprite.canvas, 0, 0);
  return ctx.canvas;
}

function drawDrips(ctx: Context, unit: Unit, sprite: Sprite, s: Knobs, t: number, start: number) {
  const id = unit.letter;
  const seed = s.seed as number;
  if (s.on === 'some' && rand(id, seed, 30) < 0.5) return;
  const { floor, colors } = floorOf(sprite);
  const color = unit.glyphs[0].color;
  for (let i = 0; i < (s.count as number); i++) {
    const at = t - start - rand(id, i, seed, 31) * 0.6 * (s.time as number);
    if (at <= 0) continue;
    const inked: number[] = [];
    floor.forEach((f, x) => f >= 0 && inked.push(x));
    if (!inked.length) return;
    const x = inked[Math.floor(inked.length * (0.12 + 0.76 * clamp((i + rand(id, i, seed, 32)) / (s.count as number))))];
    const y = floor[x];
    const grown = 1 - (1 - clamp(at / (s.time as number))) ** 2.2;
    const long = (s.length as number) * unit.px * (0.25 + 0.75 * rand(id, i, seed, 33)) * grown;
    const wide = (s.thickness as number) * unit.px * 0.11 * (0.7 + 0.6 * rand(id, i, seed, 34));
    // The letter's own colour where the drip leaves it, so a gradient carries on.
    const [cx, cy] = [sprite.x + x, sprite.y + y - wide * 0.6];
    ctx.fillStyle = colors[x] || color;
    ctx.beginPath();
    ctx.moveTo(cx - wide * 1.5, cy);
    ctx.quadraticCurveTo(cx - wide * 0.62, cy + wide, cx - wide * 0.5, cy + wide * 1.6 + long * 0.4);
    ctx.lineTo(cx - wide * 0.46, cy + long);
    ctx.arc(cx, cy + long, wide * 0.62, Math.PI, 0, true);
    ctx.lineTo(cx + wide * 0.5, cy + wide * 1.6 + long * 0.4);
    ctx.quadraticCurveTo(cx + wide * 0.62, cy + wide, cx + wide * 1.5, cy);
    ctx.fill();
    if (s.drops) {
      const every = (s.time as number) * (1 + rand(id, i, seed, 35));
      const fall = (at % every) / every;
      if (at > (s.time as number)) {
        ctx.globalAlpha = 1 - fall;
        ctx.beginPath();
        ctx.ellipse(cx, cy + long + wide + fall * fall * unit.px * 1.6, wide * 0.42, wide * 0.6, 0, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }
}

function drawUnit(ctx: Context, style: TextStyle, layout: Layout, plan: Plan, unit: Unit, pose: Pose, t: number, alpha: number) {
  const show = pose.alpha * alpha;
  if (!pose.seen || show <= 0.002) return;
  const { live } = plan;
  let change: { text: string; font?: string } | undefined;
  if (pose.scramble && unit.glyphs.length === 1) {
    const from = CHARACTERS[pose.scramble.from as string];
    change = { text: from[Math.floor(rand(Math.floor(t * (pose.scramble.rate as number)), unit.letter, 41) * from.length)] };
  }
  if (live.shuffle) {
    const font = SHUFFLED[Math.floor(rand(Math.floor(t * (live.shuffle.rate as number)), unit[plan.liveScope], 42) * SHUFFLED.length)];
    if (unit.glyphs.length === 1) change = { text: change?.text ?? unit.glyphs[0].text, font };
  }
  if (pose.scramble && unit.glyphs.length > 1) {
    // Words and lines are scrambled letter by letter too.
    for (const g of unit.glyphs) {
      const one = { ...unit, glyphs: [g], letter: g.letter, left: g.x, right: g.x + g.width, y: g.y, px: g.px };
      drawUnit(ctx, style, layout, plan, one, pose, t, alpha);
    }
    return;
  }

  const sprite = spriteOf(style, layout, unit, change);
  const { x, y, width: w, height: h } = sprite;
  let image = sprite.canvas;
  if (pose.draw) image = drawnOn(sprite, unit, pose.draw, unit.glyphs[0].color);
  if (pose.tints.length || pose.erode) {
    const work = pad(2, w, h);
    work.drawImage(image, 0, 0, w, h, 0, 0, w, h);
    work.globalCompositeOperation = 'source-atop';
    for (const [color, amount] of pose.tints) {
      if (amount <= 0) continue;
      work.globalAlpha = amount;
      work.fillStyle = color;
      work.fillRect(0, 0, w, h);
    }
    work.globalAlpha = 1;
    if (pose.erode) {
      work.globalCompositeOperation = 'destination-out';
      const pattern = work.createPattern(holesOf(pose.erode), 'repeat')!;
      const size = (pose.grain * unit.px * 2.5) / NOISE;
      pattern.setTransform(new DOMMatrix([size, 0, 0, size, (unit.letter * 97) % 256, (unit.letter * 41) % 256]));
      work.fillStyle = pattern;
      work.fillRect(0, 0, w, h);
      if (pose.erode > 0.97) work.fillRect(0, 0, w, h);
    }
    image = work.canvas;
  }

  ctx.save();
  ctx.globalAlpha = show;
  const { a, b, c, d, e, f } = pose.matrix;
  ctx.transform(a, b, c, d, e, f);

  let shown = true;
  if (pose.box) {
    const { done, s, left: from, right: to, first: drawn } = pose.box;
    const room = (s.padding as number) * unit.px;
    const [bx, by] = [from - room, unit.y - unit.px * 0.5 - room];
    const [bw, bh] = [to - from + room * 2, unit.px + room * 2];
    const wipe = s.style === 'wipe';
    const time = s.time as number;
    // A wiping box grows from the left, then leaves to the right with the letters behind it.
    const first = wipe ? 1 - (1 - clamp(done / time)) ** 3 : 1;
    const second = wipe ? 1 - (1 - clamp((done - time) / (1 - time))) ** 3 : done > time ? 1 : 0;
    const left = bx + bw * second;
    const wide = bw * first - bw * second;
    if (wide > 0.5 && drawn) {
      ctx.fillStyle = s.color as string;
      ctx.beginPath();
      ctx.roundRect(left, by, wide, bh, ((s.round as number) * Math.min(wide, bh)) / 2);
      ctx.fill();
    }
    shown = second > 0;
    if (shown && wipe && second < 1) {
      ctx.beginPath();
      ctx.rect(from - room - unit.px, y, left - from + room + unit.px, h);
      ctx.clip();
    }
  }
  if (shown) {
    if (pose.blur > 0.3) ctx.filter = `blur(${pose.blur.toFixed(2)}px)`;
    if (pose.glow > 0.01) {
      ctx.shadowColor = pose.glowColor;
      ctx.shadowBlur = pose.glowSize * pose.glow;
    }
    const drip = live.drip;
    if (drip && unit.glyphs.length === 1) {
      const lead = plan.ways.find((way) => !way.out);
      const at = drip.start === 'with' ? (lead?.starts[unit[lead.scope]] ?? 0) : (lead?.to ?? 0);
      if (!pose.shatter) drawDrips(ctx, unit, sprite, drip, t, at);
    }
    const put = () => {
      if (Math.abs(pose.flipX) > 0.05 || Math.abs(pose.flipY) > 0.05) {
        const [cx, cy] = [(unit.left + unit.right) / 2, unit.y];
        drawTurned(ctx, image, w, h, cx, cy, x, y, pose.flipX, pose.flipY, unit.px);
      } else ctx.drawImage(image, 0, 0, w, h, x, y, w, h);
    };
    if (pose.shatter && pose.shatter.away > 0.0005) drawPieces(ctx, image, sprite, unit, pose.shatter);
    else if (pose.slice && pose.slice.away > 0.05) {
      const { away, angle, side } = pose.slice;
      const [cx, cy] = [(unit.left + unit.right) / 2, unit.y];
      const reach = w + h;
      for (const half of [-1, 1]) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.translate(away * half * side, 0);
        ctx.beginPath();
        ctx.rect(-reach, half < 0 ? -reach : 0, reach * 2, reach);
        ctx.clip();
        ctx.rotate(-angle);
        ctx.translate(-cx, -cy);
        put();
        ctx.restore();
      }
    } else put();
    if (pose.glow > 0.5) put();
  }
  ctx.restore();
}

/** The cursor of typed text, at the end of what is shown. */
function drawCaret(ctx: Context, layout: Layout, plan: Plan, s: Knobs, color: string, width: number, t: number) {
  const seen = plan.units.filter((u) => plan.ways.every((w) => presence(w, u[w.scope], t) > 0));
  const last = seen.reduce<Unit | undefined>((a, b) => (a && a.letter > b.letter ? a : b), undefined);
  const busy = plan.ways.some((w) => t >= w.from && t < w.to);
  const rate = s.blink as number;
  if (!busy && rate && Math.floor(t * rate * 2) % 2) return;
  const unit = last ?? plan.units[0];
  if (!unit) return;
  const { rtl } = layout.lines[unit.line];
  const gap = (s.gap as number) * unit.px;
  const x = (last ? !rtl : rtl) ? unit.right + (last ? gap : 0) : unit.left - width - (last ? gap : 0);
  ctx.fillStyle = color;
  ctx.fillRect(x, unit.y - unit.px * 0.5, width, unit.px);
}

function drawHighlights(ctx: Context, layout: Layout, plan: Plan, motion: TextMotion, t: number, s: Knobs) {
  const scope = plan.ways[0]?.scope ?? 'line';
  for (const unit of unitsOf(layout.glyphs, scope)) {
    let from = 0;
    let to = 1;
    for (const way of plan.ways) {
      if (!way.effects.highlight) continue;
      const p = ease(way.easing === 'elastic' ? 'out' : way.easing, presence(way, unit[way.scope], t), motion.curve);
      if (way.out) from = 1 - clamp(p);
      else to = clamp(p);
    }
    if (to <= from) continue;
    const room = (s.padding as number) * unit.px;
    const wide = unit.right - unit.left + room * 2;
    const high = (s.height as number) * unit.px;
    ctx.fillStyle = s.color as string;
    ctx.beginPath();
    ctx.roundRect(unit.left - room + wide * from, unit.y - high / 2 + (s.offset as number) * unit.px, wide * (to - from), high, ((s.round as number) * high) / 2);
    ctx.fill();
  }
}

/** Lets a round light pass over the text. */
function spotlight(ctx: Context, layout: Layout, way: Way, t: number, s: Knobs, [mx, my]: [number, number]) {
  const p = clamp((t - way.from) / Math.max(0.001, way.to - way.from));
  const done = way.out ? 1 - p : p;
  if (done >= 1) return;
  const open = clamp((done - 0.75) / 0.25);
  const reach = layout.width + layout.height;
  const radius = (s.size as number) * layout.px + open * open * reach * 1.6;
  const x = layout.width * (-0.1 + 1.2 * clamp(done / 0.8));
  const light = ctx.createRadialGradient(x, layout.height / 2, radius * (1 - (s.soft as number)) * 0.95, x, layout.height / 2, radius);
  light.addColorStop(0, '#000');
  light.addColorStop(1, `rgb(0 0 0 / ${s.dim as number})`);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = light;
  ctx.fillRect(-mx, -my, layout.width + mx * 2, layout.height + my * 2);
  ctx.globalCompositeOperation = 'source-over';
}

/** Room that letters need outside their box. */
function marginOf(style: TextStyle, layout: Layout, frameHeight: number, entering: boolean): number {
  const { px } = layout;
  const { motion } = style;
  // Some scripts reach above and below the line.
  let room = px * 0.3;
  const add = (found: Knobs | null, by: (s: Record<string, number>) => number) => {
    if (found) room += by(found as Record<string, number>);
  };
  const finish = style.finish;
  add(settingsOf(FINISH.outline, finish?.outline), (s) => s.width * px);
  add(settingsOf(FINISH.shadow, finish?.shadow), (s) => (s.distance + s.blur * 1.5) * px);
  add(settingsOf(FINISH.glow, finish?.glow), (s) => s.radius * px * 1.1);
  if (motion) {
    let widest = 0;
    for (const effects of [motion.effects, { ...motion.effects, ...motion.outEffects }]) {
      const before = room;
      const get = (type: AnimateType) => settingsOf(ANIMATE[type], effects[type]);
      add(get('slide'), (s) => s.distance * frameHeight * (motion.timing.easing === 'elastic' ? 1.1 : 1));
      add(get('explode'), (s) => s.distance * 1.5 * frameHeight);
      add(get('zoom'), (s) => Math.max(0, s.from - 1) * Math.max(px, motion.timing.scope === 'letter' ? px : layout.width / 2));
      add(get('rotate'), () => (motion.timing.scope === 'letter' ? px * 0.4 : layout.width / 3));
      add(get('flip'), () => px * 0.4);
      add(get('stretch'), (s) => Math.max(0, s.amount) * (motion.timing.scope === 'letter' ? px * 0.6 : layout.width / 2));
      add(get('spacing'), (s) => Math.max(0, s.amount) * layout.width * 0.35);
      add(get('blur'), (s) => s.amount * px * 2);
      add(get('glow'), (s) => s.size * px);
      add(get('box'), (s) => s.padding * px);
      add(get('highlight'), (s) => (s.padding + Math.max(0, s.height - 1)) * px);
      add(get('slice'), (s) => s.distance * px);
      add(get('shatter'), (s) => (s.distance * 1.4 + s.fall * 1.5) * px);
      add(get('typewriter') ?? get('caret'), (s) => (s.gap + (s.width ?? 0.06)) * px);
      widest = Math.max(widest, room);
      room = before;
    }
    if (entering) room = Math.max(room, widest);
    const live = (type: LiveType) => settingsOf(LIVE[type], motion.live[type]);
    add(live('shake'), (s) => s.amount * px);
    add(live('sway'), (s) => s.amount * px);
    add(live('scale'), (s) => s.amount * (motion.liveTiming?.scope === 'line' ? layout.width / 2 : px));
    add(live('stretch'), (s) => s.amount * px);
    add(live('rotation'), (s) => (s.amount / 90) * (motion.liveTiming?.scope && motion.liveTiming.scope !== 'letter' ? layout.width / 2 : px));
    add(live('tilt'), () => px * 0.25);
    add(live('drip'), (s) => (s.length + 0.3 + (s.drops ? 1.6 : 0)) * px);
    add(live('scribble'), (s) => (s.wobble / 100) * px * 0.2);
    add(live('distress'), (s) => s.bleed * px * 0.15);
  }
  return room;
}

let shared: Context | undefined;
function surface(width: number, height: number): Context {
  const ctx = (shared ??= new OffscreenCanvas(1, 1).getContext('2d')!);
  // Setting the size also clears it.
  ctx.canvas.width = width;
  ctx.canvas.height = height;
  return ctx;
}

/**
 * Prepares the text at one moment. `reach` is how far from the middle of the
 * text anything can be seen. The canvas it draws is shared:
 * use it before drawing another text.
 */
export function pictureText(style: TextStyle, frameHeight: number, scale: number, moment?: TextMoment, reach?: [number, number]): TextPicture {
  const { motion } = style;
  const goal = layoutText(style, frameHeight, scale);
  const moving = moment && motion && (hasEffects(motion) || hasLive(motion) || motion.counter?.on || syncOf(motion));

  let t = moment?.time ?? 0;
  let layout = goal;
  let key = `${goal.id}`;
  let plan: Plan | undefined;
  let busy = false;
  if (moving) {
    const stop = settingsOf(LIVE.stopMotion, motion.live.stopMotion);
    const held = stop ? (stop.frames as number) / moment.fps : 0;
    if (held) t = Math.floor(t / held + 1e-6) * held;
    const counter = settingsOf(COUNTER, motion.counter);
    if (counter) {
      const p = clamp(t / (counter.duration as number));
      layout = layoutText(style, frameHeight, scale, countTo(style.content, counter.from as number, counter.easing === 'linear' ? p : 1 - (1 - p) ** 3));
      const { width, height } = layout;
      // Digits change width: keep the text where its end result will be.
      if (layout !== goal) layout = shifted(layout, style.align === 'left' ? 0 : (goal.width - width) * (style.align === 'right' ? 1 : 0.5), (goal.height - height) / 2, goal);
    }
    plan = planOf(style, layout, moment.length);
    const entering = plan.ways.some((w) => t >= w.from - 1e-6 && t < w.to);
    busy = entering || t < plan.settled;
    const blink = plan.blink ? Math.floor(t * plan.blink * 2) % 2 : 0;
    const gone = plan.ways.some((w) => w.out && t >= w.to);
    key = `${layout.id}|${busy || plan.always ? t.toFixed(4) : gone ? 'gone' : `still${blink}`}`;
  }

  const room = marginOf(style, goal, frameHeight, busy || !moment);
  // What is outside the frame is not drawn.
  const margin = [goal.width, goal.height].map((size, i) =>
    Math.ceil(Math.max(0, Math.min(room, (reach?.[i] ?? frameHeight) - size / 2, (8192 - size) / 2))),
  ) as [number, number];
  const [mx, my] = margin;
  key += `|${mx}|${my}`;
  const box = { width: goal.width, height: goal.height, px: goal.px, margin };

  const draw = () => {
    let ctx = surface(box.width + mx * 2, box.height + my * 2);
    const final = ctx;
    const shadow = settingsOf(FINISH.shadow, style.finish?.shadow);
    if (shadow) ctx = pad(3, box.width + mx * 2, box.height + my * 2);
    ctx.save();
    ctx.translate(mx, my);
    if (style.background) {
      let shown = 1;
      if (plan) {
        for (const w of plan.ways) {
          // The backdrop comes with the first letter and leaves with the last.
          const all = plan.units.map((u) => presence(w, u[w.scope], t));
          shown = Math.min(shown, clamp(Math.max(0, ...all) * 2));
        }
      }
      ctx.globalAlpha = shown;
      ctx.fillStyle = style.background;
      ctx.beginPath();
      ctx.roundRect(0, 0, box.width, box.height, goal.px * 0.12);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (plan && motion) drawMoving(ctx, style, motion, layout, plan, frameHeight, t, margin);
    else for (const unit of unitsOf(layout.glyphs, 'line')) {
      const s = spriteOf(style, layout, unit);
      ctx.drawImage(s.canvas, s.x, s.y);
    }
    ctx.restore();
    if (shadow) {
      const angle = ((shadow.angle as number) * Math.PI) / 180;
      const by = (shadow.distance as number) * goal.px;
      final.save();
      final.shadowColor = `${shadow.color}${Math.round((shadow.opacity as number) * 255).toString(16).padStart(2, '0')}`;
      final.shadowBlur = (shadow.blur as number) * goal.px;
      final.shadowOffsetX = Math.cos(angle) * by;
      final.shadowOffsetY = Math.sin(angle) * by;
      const { width, height } = final.canvas;
      final.drawImage(ctx.canvas, 0, 0, width, height, 0, 0, width, height);
      final.restore();
    }
    return final.canvas;
  };
  return { ...box, key, draw };
}

const moved = new WeakMap<Layout, Layout>();
function shifted(layout: Layout, dx: number, dy: number, goal: Layout): Layout {
  let next = moved.get(layout);
  if (!next) {
    next = {
      ...layout,
      width: goal.width,
      height: goal.height,
      glyphs: layout.glyphs.map((g) => ({ ...g, x: g.x + dx, y: g.y + dy })),
      lines: layout.lines.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy })),
    };
    moved.set(layout, next);
  }
  return next;
}

function drawMoving(ctx: Context, style: TextStyle, motion: TextMotion, layout: Layout, plan: Plan, frameHeight: number, t: number, margin: [number, number]) {
  const mark = settingsOf(ANIMATE.highlight, motion.effects.highlight);
  if (mark) drawHighlights(ctx, layout, plan, motion, t, mark);
  for (const unit of plan.units) {
    const echoing = plan.ways.find((w) => w.effects.echo && t > w.starts[unit[w.scope]] - 0.001);
    if (echoing) {
      const s = echoing.effects.echo!;
      for (let i = s.copies as number; i > 0; i--) {
        const back = t - i * (s.spacing as number);
        if (back <= echoing.starts[unit[echoing.scope]] || back >= echoing.starts[unit[echoing.scope]] + echoing.duration) continue;
        drawUnit(ctx, style, layout, plan, unit, poseOf(plan, motion, layout, unit, frameHeight, back), back, (s.fade as number) ** i);
      }
    }
    drawUnit(ctx, style, layout, plan, unit, poseOf(plan, motion, layout, unit, frameHeight, t), t, 1);
  }
  const gone = plan.ways.some((w) => w.out && t >= w.to - 1e-6);
  const typing = settingsOf(ANIMATE.typewriter, motion.effects.typewriter);
  const caret = settingsOf(ANIMATE.caret, motion.effects.caret);
  if (motion.in && !gone && caret) drawCaret(ctx, layout, plan, caret, caret.color as string, (caret.width as number) * layout.px, t);
  else if (motion.in && !gone && typing?.cursor) drawCaret(ctx, layout, plan, typing, style.color, layout.px * 0.06, t);
  for (const way of plan.ways) {
    if (way.effects.spotlight && t >= way.from && t < way.to) spotlight(ctx, layout, way, t, way.effects.spotlight, margin);
  }
}

// --- Finishes that the graphics card adds ---

/** One pass of the effect shader. A blur comes first where `blur` is set. */
export interface FinishPass {
  mode: 'scribble' | 'distress' | 'dust' | 'bevel' | 'sweep' | 'halo';
  a: number[];
  b?: number[];
  c?: number[];
  blur?: number;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** Rough edges, light and glow, which change without the letters being drawn again. */
export function finishPasses(style: TextStyle, picture: TextPicture, time: number, fps = 30): FinishPass[] {
  const passes: FinishPass[] = [];
  const letter = picture.px;
  const live = (type: LiveType) => settingsOf(LIVE[type], style.motion?.live[type]) as Record<string, number> | null;
  const finish = (type: 'bevel' | 'sweep' | 'glow') => settingsOf(FINISH[type], style.finish?.[type]) as Record<string, number> | null;
  const stop = live('stopMotion');
  if (stop) time = (Math.floor((time * fps) / stop.frames + 1e-6) * stop.frames) / fps;
  const step = (rate: number) => (rate ? Math.floor(time * rate + 1e-6) % 997 : 0);
  // Where the text box is within the picture, which has room around it.
  const [mx, my] = picture.margin;
  const box = [picture.width / (picture.width + mx * 2), picture.height / (picture.height + my * 2)];

  const scribble = live('scribble');
  if (scribble) {
    passes.push({
      mode: 'scribble',
      a: [(scribble.wobble / 100) * letter * 0.16, (scribble.grit / 100) * letter * 0.05, letter * (0.7 - (scribble.detail / 100) * 0.55), step(scribble.rate)],
    });
  }
  const distress = live('distress');
  if (distress) {
    const at = distress as unknown as Knobs;
    const move = at.drift === 'off' ? 0 : at.drift === 'left' ? -1 : 1;
    const position = move ? ((((distress.position + move * distress.speed * time) % 1.4) + 1.4) % 1.4) - 0.2 : distress.position;
    passes.push({
      mode: 'distress',
      a: [Math.max(1, distress.bleed * letter * 0.12), distress.grit, distress.crunch, distress.seed * 13 + (at.boil ? step(distress.rate) : 0)],
      b: [at.edges === 'soft' ? 1 : 0, at.way === 'sideways' ? 1 : at.way === 'vertical' ? 2 : 0, distress.bleed, letter],
      c: [distress.band >= 1 ? 9 : distress.band, distress.soft, (distress.angle * Math.PI) / 180, position],
    });
  }
  const dust = live('dust');
  if (dust) passes.push({ mode: 'dust', a: [dust.amount, Math.max(1.5, dust.size * letter * 0.09), dust.seed * 7 + step(dust.rate)] });
  const bevel = finish('bevel');
  if (bevel) {
    const angle = (bevel.angle * Math.PI) / 180;
    passes.push({ mode: 'bevel', a: [bevel.depth, Math.max(1, (0.01 + bevel.soft * 0.06) * letter), -Math.cos(angle), -Math.sin(angle)] });
  }
  const sweep = finish('sweep');
  if (sweep) {
    const span = 1 + sweep.width + sweep.spacing * (sweep.count - 1);
    const position = sweep.speed ? ((((sweep.position + time * sweep.speed + sweep.width / 2) % span) + span) % span) - sweep.width / 2 : sweep.position;
    passes.push({
      mode: 'sweep',
      a: [(sweep.angle * Math.PI) / 180, sweep.width, sweep.soft, position],
      b: [sweep.intensity, sweep.glint, sweep.count, sweep.spacing],
      c: [...box, picture.width / picture.height, 0],
    });
  }
  const glow = finish('glow');
  if (glow) {
    const at = glow as unknown as Knobs;
    passes.push({ mode: 'halo', a: [...rgb(at.color as string), glow.intensity], b: [at.own ? 1 : 0, glow.spread], blur: glow.radius * letter });
  }
  return passes;
}
