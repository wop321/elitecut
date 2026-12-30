import { LOOKS, defaultMotion } from './text';
import type { Knobs, MotionTiming, TextMotion, TextStyle } from './types';

export interface TextPreset {
  name: string;
  style: Partial<TextStyle>;
  /** Offset from the middle of the frame. */
  at?: { x: number; y: number };
}

type Shape = Omit<Partial<TextMotion>, 'timing'> & { timing?: Partial<MotionTiming> };

const motion = (effects: Record<string, Knobs | true>, { timing, live, ...rest }: Shape = {}): TextMotion => ({
  ...defaultMotion(),
  ...rest,
  timing: { ...defaultMotion().timing, ...timing },
  effects: turnedOn(effects),
  live: turnedOn((live ?? {}) as Record<string, Knobs | true>),
});
const turnedOn = (group: Record<string, Knobs | true>) =>
  Object.fromEntries(Object.entries(group).map(([type, knobs]) => [type, knobs === true ? { on: true } : { on: true, ...knobs }]));

const letters = (duration: number, between: number, easing: MotionTiming['easing'] = 'out') => ({ duration, between, easing, scope: 'letter' as const });
const words = (duration: number, between: number, easing: MotionTiming['easing'] = 'out') => ({ duration, between, easing, scope: 'word' as const });
const lines = (duration: number, between: number, easing: MotionTiming['easing'] = 'out') => ({ duration, between, easing, scope: 'line' as const });

const IMPACT = 'Impact, "Arial Narrow Bold", sans-serif';
const MONO = 'Consolas, monospace';
const BLACK = '"Arial Black", Arial, sans-serif';
const HAND = '"Segoe Print", "Bradley Hand", cursive';
const SERIF = 'Georgia, serif';

export const TEXT_PRESETS: [group: string, presets: TextPreset[]][] = [
  ['Basic', [
    { name: 'Title', style: {} },
    { name: 'Subtitle', style: { content: 'Your subtitle', size: 0.055, weight: 400 }, at: { x: 0, y: 0.38 } },
    { name: 'Lower Third', style: { content: 'Name\nRole', size: 0.05, align: 'left', background: '#17171a' }, at: { x: -0.32, y: 0.33 } },
    { name: 'Headline', style: { content: 'HEADLINE', size: 0.2, font: IMPACT, weight: 400 } },
  ]],
  ['Smooth', [
    { name: 'Soft Rise', style: { motion: motion({ fade: true, slide: { distance: 0.05 } }, { timing: letters(0.7, 0.035) }) } },
    { name: 'Word Rise', style: { content: 'One word at a time', size: 0.09, motion: motion({ fade: true, slide: { distance: 0.06 }, blur: { amount: 0.08 } }, { timing: words(0.8, 0.12) }) } },
    { name: 'Focus Pull', style: { motion: motion({ fade: true, blur: { amount: 0.4 } }, { timing: letters(0.9, 0.05) }) } },
    { name: 'Dream', style: { font: SERIF, weight: 400, italic: true, motion: motion({ fade: true, blur: { amount: 0.3 }, zoom: { from: 1.35 } }, { timing: words(1.2, 0.18) }) } },
    { name: 'Breathe', style: { content: 'BREATHE', size: 0.08, weight: 400, spacing: 0.25, motion: motion({ fade: true, blur: { amount: 0.15 }, spacing: { amount: 0.9 } }, { timing: letters(1.4, 0) }) } },
    { name: 'From Center', style: { motion: motion({ fade: true, slide: { distance: 0.08, direction: 'down' } }, { timing: letters(0.7, 0.06), order: 'center' }) } },
    { name: 'Drift Left', style: { content: 'Two lines\nof text', size: 0.09, align: 'left', motion: motion({ fade: true, slide: { distance: 0.15, direction: 'left' } }, { timing: lines(1, 0.15) }) } },
    { name: 'Lean In', style: { motion: motion({ fade: true, rotate: { angle: 25, pivot: 'base' }, slide: { distance: 0.04 } }, { timing: letters(0.7, 0.04) }) } },
  ]],
  ['Punchy', [
    { name: 'Pop', style: { content: 'Pop goes this', font: BLACK, weight: 400, size: 0.09, motion: motion({ zoom: { from: 0 }, fade: true }, { timing: words(0.7, 0.14, 'elastic') }) } },
    { name: 'Slam', style: { content: 'SLAM', size: 0.2, font: IMPACT, weight: 400, motion: motion({ fade: true, zoom: { from: 2.6 }, blur: { amount: 0.2 } }, { timing: words(0.35, 0.18) }) } },
    { name: 'Bounce', style: { motion: motion({ fade: true, slide: { distance: 0.12, direction: 'up' } }, { timing: letters(0.9, 0.05, 'elastic') }) } },
    { name: 'Swing', style: { motion: motion({ fade: true, rotate: { angle: 90, pivot: 'base' } }, { timing: letters(1, 0.05, 'elastic') }) } },
    { name: 'Flip Board', style: { content: 'FLIP BOARD', weight: 700, motion: motion({ fade: true, flip: { angle: 90, axis: 'x' } }, { timing: letters(0.6, 0.05) }) } },
    { name: 'Swing Doors', style: { content: 'Through the door', size: 0.09, motion: motion({ fade: true, flip: { angle: -100, axis: 'y' } }, { timing: words(0.8, 0.15) }) } },
    { name: 'Rubber', style: { font: BLACK, weight: 400, size: 0.09, motion: motion({ fade: true, stretch: { amount: 1.8, way: 'tall' } }, { timing: letters(0.9, 0.05, 'elastic') }) } },
    { name: 'Whip', style: { italic: true, motion: motion({ fade: true, slide: { distance: 0.5, direction: 'right' }, blur: { amount: 0.15 }, echo: { copies: 5, spacing: 0.03 } }, { timing: words(0.6, 0.12) }) } },
    { name: 'Burst', style: { font: BLACK, weight: 400, size: 0.09, motion: motion({ explode: { distance: 0.35, spin: 240 } }, { timing: letters(0.9, 0.01) }) } },
  ]],
  ['Typing', [
    { name: 'Typewriter', style: { content: 'Some words', size: 0.07, font: MONO, weight: 400, motion: motion({ typewriter: true }, { timing: letters(0.1, 0.08), out: false }) } },
    { name: 'Human Typing', style: { content: 'Typed by hand, really.', size: 0.065, weight: 400, motion: motion({ typewriter: { cadence: 'natural', out: true } }, { timing: letters(0.1, 0.07) }) } },
    { name: 'Block Type', style: { weight: 700, motion: motion({ box: { time: 0.18 }, slide: { distance: 0.03, direction: 'left' } }, { timing: letters(0.45, 0.07) }) } },
    { name: 'Red Cursor', style: { motion: motion({ caret: true, fade: true }, { timing: letters(0.3, 0.06) }) } },
    { name: 'Decode', style: { content: 'DECODING', font: MONO, motion: motion({ scramble: true, fade: true }, { timing: letters(0.9, 0.07) }) } },
    { name: 'Terminal', style: { content: '> run program', size: 0.07, font: MONO, weight: 400, color: '#5dff9b', finish: { glow: { on: true, intensity: 0.4 } }, motion: motion({ typewriter: true, scramble: { from: 'binary' } }, { timing: letters(0.25, 0.06), out: false }) } },
  ]],
  ['Reveal', [
    { name: 'Brush On', style: { content: 'Written', font: HAND, size: 0.14, motion: motion({ draw: { order: 'single' } }, { timing: letters(0.6, 0.12), out: false }) } },
    { name: 'Outline On', style: { size: 0.13, motion: motion({ draw: { style: 'outline', width: 0.12 } }, { timing: letters(1.4, 0.06) }) } },
    { name: 'Block Wipe', style: { content: 'Block\nwipe', size: 0.11, align: 'left', motion: motion({ box: { style: 'wipe', color: '#e5483d', time: 0.45 } }, { timing: lines(0.9, 0.15) }) } },
    { name: 'Marker', style: { content: 'Mark this', color: '#17171a', motion: motion({ highlight: true, fade: true }, { timing: words(0.7, 0.2) }) } },
    { name: 'Split', style: { font: BLACK, weight: 400, motion: motion({ slice: { distance: 0.9 } }, { timing: words(0.8, 0.12) }) } },
    { name: 'Spotlight', style: { content: 'IN THE LIGHT', motion: motion({ spotlight: true }, { timing: lines(2.2, 0), out: false }) } },
    { name: 'Glow Up', style: { motion: motion({ glow: true, blur: { amount: 0.12 } }, { timing: letters(1, 0.08) }) } },
    { name: 'Dissolve', style: { font: BLACK, weight: 400, motion: motion({ erode: true }, { timing: letters(1.1, 0.06) }) } },
    { name: 'Loose Wire', style: { motion: motion({ flicker: true }, { timing: letters(0.8, 0.08), order: 'random' }) } },
  ]],
  ['Rough', [
    { name: 'Paint Drip', style: { font: BLACK, weight: 400, size: 0.13, color: '#e33b2e', motion: motion({ fade: true, slide: { distance: 0.03 } }, { timing: letters(0.5, 0.05), live: { drip: { on: true, length: 0.9 } } }) } },
    { name: 'Old Print', style: { content: 'OLD PRINT', font: IMPACT, weight: 400, size: 0.16, motion: motion({ fade: true }, { timing: lines(0.4, 0), live: { distress: { on: true } } }) } },
    { name: 'Scribble', style: { content: 'Scribble', font: HAND, size: 0.14, motion: motion({ draw: { order: 'single' } }, { timing: letters(0.5, 0.12), out: false, live: { scribble: { on: true }, stopMotion: { on: true } } }) } },
    { name: 'Paper Cut', style: { font: BLACK, weight: 400, motion: motion({ zoom: { from: 0.4 } }, { timing: letters(0.3, 0.07), live: { shake: { on: true, amount: 0.05, speed: 5 }, rotation: { on: true, amount: 5, speed: 2 }, stopMotion: { on: true, frames: 6 } } }) } },
    { name: 'Film Title', style: { content: 'A Film Title', font: SERIF, weight: 400, motion: motion({ fade: true, flicker: { depth: 0.4 } }, { timing: lines(1.4, 0), live: { dust: { on: true } } }) } },
    { name: 'Shattered', style: { content: 'SHATTER', font: IMPACT, weight: 400, size: 0.18, motion: motion({ shatter: true }, { timing: letters(0.9, 0.03) }) } },
    { name: 'Ransom', style: { content: 'WE HAVE IT', size: 0.12, motion: motion({ typewriter: { cursor: false } }, { timing: letters(0.1, 0.1), out: false, live: { shuffle: { on: true, rate: 3 }, shake: { on: true, amount: 0.04, speed: 3 }, stopMotion: { on: true, frames: 5 } } }) } },
    { name: 'Horror', style: { content: 'HORROR', font: IMPACT, weight: 400, size: 0.2, finish: LOOKS.Ember, motion: motion({ fade: true, blur: true }, { timing: letters(0.7, 0.08), outEffects: { shatter: { on: true }, blur: { on: false } }, live: { drip: { on: true, length: 1.2, count: 3 }, distress: { on: true }, scribble: { on: true }, stopMotion: { on: true, frames: 5 } } }) } },
  ]],
  ['Always Moving', [
    { name: 'Wave', style: { motion: motion({ fade: true }, { timing: letters(0.5, 0.04), live: { sway: { on: true } } }) } },
    { name: 'Nervous', style: { motion: motion({ fade: true }, { timing: letters(0.3, 0.02), live: { shake: { on: true } } }) } },
    { name: 'Heartbeat', style: { content: 'Heartbeat', motion: motion({ fade: true }, { timing: words(0.5, 0.1), liveTiming: { scope: 'line' }, live: { scale: { on: true, speed: 1.2 } } }) } },
    { name: 'Windy', style: { motion: motion({ fade: true, slide: true }, { timing: letters(0.6, 0.04), live: { tilt: { on: true } } }) } },
    { name: 'Party', style: { font: BLACK, weight: 400, motion: motion({ zoom: true }, { timing: letters(0.7, 0.05, 'elastic'), live: { color: { on: true, colors: 'rainbow' }, sway: { on: true, speed: 1.2 } } }) } },
    { name: 'Jelly', style: { font: BLACK, weight: 400, motion: motion({ fade: true, zoom: { from: 0.5 } }, { timing: letters(0.9, 0.05, 'elastic'), live: { stretch: { on: true } } }) } },
  ]],
  ['Looks', [
    ...Object.entries(LOOKS).map(([name, finish]) => ({
      name,
      style: { size: 0.14, finish, motion: motion({ fade: true, zoom: { from: 0.85 }, blur: { amount: 0.1 } }, { timing: letters(0.8, 0.05) }) },
    })),
    { name: 'Neon Sign', style: { content: 'OPEN LATE', color: '#ff5ec8', weight: 400, finish: { glow: { on: true, radius: 0.8, intensity: 0.9, spread: 1.6 } }, motion: motion({ flicker: { rate: 20 } }, { timing: words(0.9, 0.3) }) } },
    { name: 'Comic', style: { content: 'KAPOW!', color: '#ffd400', font: IMPACT, weight: 400, italic: true, size: 0.2, finish: { outline: { on: true, width: 0.08 }, shadow: { on: true, color: '#e5483d', opacity: 1, blur: 0, distance: 0.1 } }, motion: motion({ zoom: { from: 0 }, rotate: { angle: 20 } }, { timing: words(0.7, 0.1, 'elastic') }) } },
    { name: 'Hollow', style: { content: 'HOLLOW', font: IMPACT, weight: 400, size: 0.2, finish: { outline: { on: true, color: '#ffffff', width: 0.025, hollow: true } }, motion: motion({ fade: true, slide: { distance: 0.1 } }, { timing: letters(0.7, 0.05) }) } },
  ]],
  ['Counters', [
    { name: 'Money', style: { content: '$12,500', size: 0.16, motion: motion({ fade: true, slide: true }, { timing: lines(0.5, 0), counter: { on: true } }) } },
    { name: 'Milestone', style: { content: '1,000,000', size: 0.16, finish: LOOKS.Gold, motion: motion({ fade: true, blur: true }, { timing: lines(0.7, 0), counter: { on: true, duration: 2.5 } }) } },
    { name: 'Percent', style: { content: '98.7%', size: 0.18, motion: motion({ fade: true }, { timing: lines(0.4, 0), counter: { on: true } }) } },
    { name: 'Countdown', style: { content: '0:00', size: 0.18, font: MONO, motion: motion({}, { counter: { on: true, from: 5, duration: 5, easing: 'linear' } }) } },
  ]],
  ['Captions', [
    { name: 'Word Pop', style: { content: 'Say it like this', font: BLACK, weight: 400, size: 0.065, finish: { outline: { on: true, width: 0.09 } }, motion: motion({ zoom: { from: 0.3 }, fade: true }, { timing: words(0.35, 0.16, 'elastic'), out: false }) }, at: { x: 0, y: 0.3 } },
    { name: 'Yellow Words', style: { content: 'Say it like this', font: BLACK, weight: 400, size: 0.065, finish: { outline: { on: true, width: 0.09 } }, motion: motion({ color: { color: '#ffd400' }, slide: { distance: 0.02 }, fade: true }, { timing: words(0.45, 0.2), out: false }) }, at: { x: 0, y: 0.3 } },
    { name: 'Marked Words', style: { content: 'Say it like this', size: 0.06, motion: motion({ highlight: { color: '#e5483d', height: 1.15 }, fade: true }, { timing: words(0.4, 0.2), out: false }) }, at: { x: 0, y: 0.3 } },
  ]],
];

/** The preset's look and motion with the content, and any word times, of a title that exists. */
export function restyle(text: TextStyle, preset: Partial<TextStyle>): TextStyle {
  const { content, align, spans, background, motion: old } = text;
  const { sync, synced } = old ?? {};
  const next = preset.motion ?? (sync && { ...defaultMotion(), in: false, out: false });
  return {
    font: 'Segoe UI, system-ui, sans-serif',
    weight: 700,
    color: '#ffffff',
    ...preset,
    content,
    align,
    spans,
    background: preset.background ?? background,
    size: text.size,
    motion: next && { ...next, ...(sync && { sync, synced }) },
  };
}
