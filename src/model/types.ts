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
  /** Look applied to a still on the Photo page. */
  grade?: Grade;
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

/** Red, green, blue and master amounts. 0 is neutral. */
export type Wheel = [r: number, g: number, b: number, master: number];
export type CurvePoint = [x: number, y: number];

export interface Grade {
  lift: Wheel;
  gamma: Wheel;
  gain: Wheel;
  offset: Wheel;
  /** Neutral at 1. */
  contrast: number;
  pivot: number;
  saturation: number;
  /** Degrees. */
  hue: number;
  temperature: number;
  tint: number;
  curves: Record<'y' | 'r' | 'g' | 'b', CurvePoint[]>;
}

export type EffectType =
  | 'crop'
  | 'blur'
  | 'glow'
  | 'sharpen'
  | 'pixelate'
  | 'split'
  | 'grain'
  | 'vignette'
  | 'mirror'
  | 'key';

export interface Effect {
  id: string;
  type: EffectType;
  enabled: boolean;
  params: Record<string, number>;
  color?: string;
}

export interface Keyframe {
  /** On the clip's source clock, so trimming does not shift it. */
  time: Us;
  transform: Transform;
}

export interface Equalizer {
  /** Decibels. */
  low: number;
  mid: number;
  high: number;
}

export interface Marker {
  id: string;
  time: Us;
}

/** Follows one subject through a clip. The tracked outlines are stored apart from the project. */
export interface Mask {
  /** Names the stored outlines. Parts of a split clip share them. */
  id: string;
  /** Cut the subject out, or keep effects and color to the subject. */
  use: 'cutout' | 'limit';
  /** Everything but the subject. */
  invert: boolean;
  /** 0 to 100. */
  soft: number;
  /** -100 to 100. */
  grow: number;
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
  grade?: Grade;
  /** Applied in order, before the grade. */
  effects?: Effect[];
  mask?: Mask;
  /** Sorted by time. When present, these override `transform`. */
  keyframes?: Keyframe[];
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  /** Mixer level; 1 when absent. */
  volume?: number;
  /** -1 (left) to 1 (right). */
  pan?: number;
  solo?: boolean;
  eq?: Equalizer;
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
  markers?: Marker[];
  /** Range to play in a loop or export. */
  markIn?: Us;
  markOut?: Us;
  /** Mixer level of the whole mix; 1 when absent. */
  masterVolume?: number;
}
