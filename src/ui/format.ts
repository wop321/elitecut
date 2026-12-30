import { toFrame } from '../model/ops';
import type { Us } from '../model/types';

const pad = (n: number) => String(n).padStart(2, '0');

/** hh:mm:ss:ff */
export function timecode(t: Us, fps: number): string {
  const frames = toFrame(t, fps);
  const s = Math.floor(frames / fps);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, frames % fps].map(pad).join(':');
}

export function clock(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
