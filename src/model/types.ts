/** All times are integer microseconds. */
export type Us = number;
export const SECOND = 1_000_000;

export type TrackKind = 'video' | 'audio' | 'text';
export type AssetKind = 'video' | 'audio' | 'image';
export type TransitionType = 'crossfade' | 'dip' | 'wipe';

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  /** File size in bytes; used with the name to relink missing media. */
  size: number;
  /** 0 for images, which have no intrinsic length. */
  duration: Us;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface Transform {
  /** Offset from the canvas centre, as a fraction of canvas width / height. */
  x: number;
  y: number;
  /** 1 = fit inside the canvas. */
  scale: number;
  opacity: number;
}

export interface TextStyle {
  content: string;
  font: string;
  /** Fraction of the canvas height. */
  size: number;
  weight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  background: string | null;
}

export interface Transition {
  type: TransitionType;
  duration: Us;
}

export interface Clip {
  id: string;
  assetId?: string;
  /** Position on the timeline. */
  start: Us;
  /** Range used from the source. Images and text always have inPoint 0. */
  inPoint: Us;
  outPoint: Us;
  volume: number;
  transform: Transform;
  text?: TextStyle;
  transitionIn?: Transition;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  /** Mixer level; 1 when absent. */
  volume?: number;
  clips: Clip[];
}

export interface Settings {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
}

export interface Project {
  name?: string;
  settings: Settings;
  assets: Asset[];
  /** Top-most track first, as shown in the timeline. */
  tracks: Track[];
}
