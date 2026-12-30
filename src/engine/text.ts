import type { TextStyle } from '../model/types';

/** Draws text to its own canvas, sized to fit it at the final output resolution. */
export function renderText(style: TextStyle, canvasHeight: number, scale: number): OffscreenCanvas {
  const px = Math.max(4, style.size * canvasHeight * scale);
  const lines = style.content.split('\n');
  const lineHeight = px * 1.2;
  const padX = style.background ? px * 0.4 : px * 0.1;
  const padY = style.background ? px * 0.2 : px * 0.1;
  const font = `${style.weight} ${px}px ${style.font}`;

  const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  measure.font = font;
  const textWidth = Math.max(1, ...lines.map((l) => measure.measureText(l).width));

  const canvas = new OffscreenCanvas(
    Math.min(8192, Math.ceil(textWidth + padX * 2)),
    Math.min(8192, Math.ceil(lineHeight * lines.length + padY * 2)),
  );
  const ctx = canvas.getContext('2d')!;
  if (style.background) {
    ctx.fillStyle = style.background;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, px * 0.12);
    ctx.fill();
  }
  ctx.font = font;
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align;
  ctx.textBaseline = 'middle';
  const x =
    style.align === 'left' ? padX : style.align === 'right' ? canvas.width - padX : canvas.width / 2;
  lines.forEach((line, i) => ctx.fillText(line, x, padY + lineHeight * (i + 0.5)));
  return canvas;
}
