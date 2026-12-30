import { FINISH, settingsOf } from '../../model/text';
import type { TextScope, TextSpan, TextStyle } from '../../model/types';

/** One letter, or a run of letters that always moves as one. */
export interface Glyph {
  text: string;
  /** Left edge and middle of the line, in canvas pixels from the text box's corner. */
  x: number;
  y: number;
  width: number;
  px: number;
  font: string;
  color: string;
  letter: number;
  word: number;
  line: number;
}

export interface Line {
  x: number;
  y: number;
  width: number;
  height: number;
  rtl: boolean;
}

export interface Layout {
  /** Differs whenever the picture would. */
  id: number;
  glyphs: Glyph[];
  lines: Line[];
  width: number;
  height: number;
  /** Letter size in pixels. */
  px: number;
}

const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Letters of these scripts change shape next to each other, so they stay together. */
const JOINED = /[\u0600-\u08ff\u0900-\u0dff\ufb50-\ufdff\ufe70-\ufeff]/;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const FIRST_STRONG = /[\p{L}]/u;

export const fontOf = (weight: number, italic: boolean | undefined, px: number, family: string) =>
  `${italic ? 'italic ' : ''}${weight} ${px}px ${family}`;

let layouts = new WeakMap<TextStyle, Map<string, Layout>>();
let ids = 0;

/** For when a font was added or removed: letters may have other sizes now. */
export const forgetLayouts = () => void (layouts = new WeakMap());

/** Places each letter. `shown` can differ from the content while a counter runs. */
export function layoutText(style: TextStyle, height: number, scale: number, shown = style.content): Layout {
  let known = layouts.get(style);
  if (!known) layouts.set(style, (known = new Map()));
  const key = `${height}|${scale}|${shown}`;
  let layout = known.get(key);
  if (!layout) {
    if (known.size > 40) known.clear();
    known.set(key, (layout = place(style, height, scale, shown)));
  }
  return layout;
}

function place(style: TextStyle, height: number, scale: number, shown: string): Layout {
  const px = Math.max(4, style.size * height * scale);
  const lineHeight = px * (style.lineHeight ?? 1.2);
  const padX = style.background ? px * 0.4 : px * 0.1;
  const padY = style.background ? px * 0.2 : px * 0.1;
  const spacing = (style.spacing ?? 0) * px;
  const spanAt = (i: number) => style.spans?.findLast((s) => s.from <= i && i < s.to);
  const whole = !style.motion && !style.spans && !spacing;

  const glyphs: Glyph[] = [];
  const lines: Line[] = [];
  let at = 0;
  let top = padY;
  let letter = 0;
  let word = 0;
  shown.split('\n').forEach((content, index) => {
    const rtl = RIGHT_TO_LEFT.test(content.match(FIRST_STRONG)?.[0] ?? '');
    const tallest = Math.max(1, ...(style.spans ?? []).filter((s) => s.from < at + content.length && s.to > at).map((s) => s.size ?? 1));
    const y = top + lineHeight * (tallest - 0.5);
    top += lineHeight * tallest;
    const row: Glyph[] = [];
    let width = 0;
    // Words are found first: they are what letters are measured in, so kerning is kept.
    for (const { 0: text, index: from } of whole ? [Object.assign([content], { index: 0 })] : content.matchAll(/\s+|\S+/g)) {
      const pieces: { text: string; span?: TextSpan }[] = [];
      const joined = whole || JOINED.test(text) || /^\s/.test(text);
      for (const { segment, index: i } of graphemes.segment(text)) {
        const span = spanAt(at + from + i);
        const last = pieces.at(-1);
        if (joined && last && last.span === span) last.text += segment;
        else pieces.push({ text: segment, span });
      }
      let run = '';
      pieces.forEach(({ text: piece, span }, i) => {
        const size = px * (span?.size ?? 1);
        const font = fontOf(span?.weight ?? style.weight, span?.italic ?? style.italic, size, span?.font ?? style.font);
        if (i && pieces[i - 1].span !== span) run = '';
        measure.font = font;
        const before = run ? measure.measureText(run).width : 0;
        run += piece;
        const wide = measure.measureText(run).width - before;
        const x = width;
        width += wide + spacing;
        if (!piece.trim()) return;
        // Larger letters stand on the same line as the rest.
        row.push({ text: piece, x, y: y - 0.35 * (size - px), width: wide, px: size, font, color: span?.color ?? style.color, letter: letter++, word, line: index });
      });
      if (text.trim()) word++;
    }
    if (row.length) width -= spacing;
    // Whole words run from the right. Letters inside a joined word are drawn by the font.
    if (rtl && !whole) for (const g of row) g.x = width - g.x - g.width;
    glyphs.push(...row);
    lines.push({ x: 0, y, width: Math.max(0, width), height: lineHeight, rtl });
    at += content.length + 1;
  });

  const widest = Math.max(1, ...lines.map((l) => l.width));
  const layout: Layout = {
    id: ++ids,
    glyphs,
    lines,
    px,
    width: Math.min(8192, Math.ceil(widest + padX * 2)),
    height: Math.min(8192, Math.ceil(top + padY)),
  };
  alignLines(layout, style.align, padX, layout.width);
  return layout;
}

function alignLines(layout: Layout, align: TextStyle['align'], pad: number, width: number) {
  layout.lines.forEach((line, i) => {
    const x = align === 'left' ? pad : align === 'right' ? width - pad - line.width : (width - line.width) / 2;
    line.x = x;
    for (const g of layout.glyphs) if (g.line === i) g.x += x;
  });
}

/** Letters that move together. */
export interface Unit {
  glyphs: Glyph[];
  letter: number;
  word: number;
  line: number;
  left: number;
  right: number;
  /** Middle of the line, and the size of its letters. */
  y: number;
  px: number;
}

const SIZE: Record<TextScope, number> = { letter: 0, word: 1, line: 2 };
export const finest = (...scopes: TextScope[]) => scopes.reduce((a, b) => (SIZE[b] < SIZE[a] ? b : a));

export function unitsOf(glyphs: Glyph[], scope: TextScope): Unit[] {
  const units: Unit[] = [];
  for (const g of glyphs) {
    const last = units.at(-1);
    if (last && last[scope] === g[scope]) {
      last.glyphs.push(g);
      last.left = Math.min(last.left, g.x);
      last.right = Math.max(last.right, g.x + g.width);
      last.px = Math.max(last.px, g.px);
    } else {
      units.push({ glyphs: [g], letter: g.letter, word: g.word, line: g.line, left: g.x, right: g.x + g.width, y: g.y, px: g.px });
    }
  }
  return units;
}

interface Floor {
  /** Lowest inked row of each column, or -1, and its color. */
  floor: Int32Array;
  colors: string[];
}

/** Letters drawn upright in their final look, with room around them for the outline. */
export interface Sprite {
  canvas: OffscreenCanvas;
  /** Where its corner belongs in the text box. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Filled in when needed. */
  floor?: Floor;
}

const sprites = new Map<string, Sprite>();
let spritePixels = 0;

/** Paints letters with the text's fill and outline. */
export function spriteOf(style: TextStyle, layout: Layout, unit: Unit, change?: { text: string; font?: string }): Sprite {
  const key = `${layout.id}|${unit.letter}|${unit.glyphs.length}|${change?.text ?? ''}|${change?.font ?? ''}`;
  const known = sprites.get(key);
  if (known) return known;
  if (spritePixels > 24_000_000) {
    sprites.clear();
    spritePixels = 0;
  }
  const outline = settingsOf(FINISH.outline, style.finish?.outline);
  const edge = outline ? (outline.width as number) * layout.px : 0;
  const pad = Math.ceil(unit.px * 0.25 + edge);
  const x = Math.floor(unit.left - pad);
  const y = Math.floor(unit.y - unit.px * 0.75 - pad);
  const width = Math.min(8192, Math.ceil(unit.right + pad) - x);
  const height = Math.min(8192, Math.ceil(unit.px * 1.5 + pad * 2));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.translate(-x, -y);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const gradient = settingsOf(FINISH.gradient, style.finish?.gradient);
  const paint = (g: Glyph, stroke: boolean) => {
    ctx.font = change?.font ? fontOf(style.weight, style.italic, g.px, change.font) : g.font;
    const text = change?.text ?? g.text;
    let at = g.x;
    if (change) {
      ctx.textAlign = 'center';
      at += g.width / 2;
    }
    if (stroke) ctx.strokeText(text, at, g.y);
    else ctx.fillText(text, at, g.y);
  };
  if (outline && edge) {
    ctx.strokeStyle = outline.color as string;
    ctx.lineWidth = edge * 2;
    for (const g of unit.glyphs) paint(g, true);
  }
  if (outline?.hollow) {
    ctx.globalCompositeOperation = 'destination-out';
    for (const g of unit.glyphs) paint(g, false);
  } else {
    for (const g of unit.glyphs) {
      ctx.fillStyle = gradient ? fillOf(ctx, layout, g, gradient as { a: string; b: string; c: string; angle: number }) : g.color;
      paint(g, false);
    }
  }
  const sprite = { canvas, x, y, width, height };
  sprites.set(key, sprite);
  spritePixels += width * height;
  return sprite;
}

type Context = OffscreenCanvasRenderingContext2D;

/** A gradient over the line that a letter is on. */
function fillOf(ctx: Context, layout: Layout, g: Glyph, s: { a: string; b: string; c: string; angle: number }) {
  const line = layout.lines[g.line];
  const [dx, dy] = [Math.cos((s.angle * Math.PI) / 180), Math.sin((s.angle * Math.PI) / 180)];
  const reach = (Math.abs(dx) * line.width) / 2 + Math.abs(dy) * g.px * 0.42;
  const [cx, cy] = [line.x + line.width / 2, line.y];
  const fill = ctx.createLinearGradient(cx - dx * reach, cy - dy * reach, cx + dx * reach, cy + dy * reach);
  fill.addColorStop(0, s.a);
  fill.addColorStop(0.5, s.b);
  fill.addColorStop(1, s.c);
  return fill;
}

let reader: Context | undefined;

/** Where the ink of a sprite ends, for each column. */
export function floorOf(sprite: Sprite): Floor {
  if (sprite.floor) return sprite.floor;
  const { width, height } = sprite;
  // Read from a copy, as a canvas that is read from becomes slow to draw.
  reader ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
  reader.canvas.width = width;
  reader.canvas.height = height;
  reader.drawImage(sprite.canvas, 0, 0);
  const { data } = reader.getImageData(0, 0, width, height);
  const floor = new Int32Array(width).fill(-1);
  const colors: string[] = [];
  for (let x = 0; x < width; x++) {
    for (let y = height - 1; y >= 0; y--) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 230) continue;
      floor[x] = y;
      colors[x] = `rgb(${data[at]} ${data[at + 1]} ${data[at + 2]})`;
      break;
    }
  }
  return (sprite.floor = { floor, colors });
}
