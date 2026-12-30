import { toFrame } from '../model/ops';
import type { Us } from '../model/types';

const pad = (n: number) => String(n).padStart(2, '0');

/** mm:ss:ff, with hours when needed. */
export function timecode(t: Us, fps: number): string {
  const frames = toFrame(t, fps);
  const s = Math.floor(frames / fps);
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(frames % fps)}`;
}

export function clock(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
