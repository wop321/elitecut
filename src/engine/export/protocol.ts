import type { Project, Us } from '../../model/types';
import type { OwnFont } from '../fonts';
import type { MaskTrack } from '../masks';

export type VideoFormat = 'avc' | 'hevc' | 'av1' | 'vp9';
export type ExportQuality = 'low' | 'medium' | 'high';

export interface ExportRequest {
  type: 'start';
  project: Project;
  files: [assetId: string, file: File][];
  masks: [maskId: string, track: MaskTrack][];
  fonts: OwnFont[];
  width: number;
  height: number;
  range: { start: Us; end: Us };
  format: VideoFormat;
  quality: ExportQuality;
  /** Copy unedited H.264 footage instead of encoding it again. */
  smart: boolean;
  /** Use the desktop app's Rust exporter where possible. */
  native: boolean;
  /** Name to save under, where the app saves the file itself. */
  filename: string;
  /** Total audio sample frames, or 0 for a silent timeline. */
  audioFrames: number;
}

export interface AudioReply {
  type: 'audio';
  startFrame: number;
  /** Planar stereo. */
  data: Float32Array<ArrayBuffer>;
}

export type ToWorker = ExportRequest | AudioReply;

export type FromWorker =
  | { type: 'need-audio'; startFrame: number; frames: number }
  | { type: 'progress'; frame: number; total: number; copied: number }
  | { type: 'native'; job: string }
  | { type: 'done'; buffer: ArrayBuffer; mimeType: string }
  | { type: 'saved'; name: string; size: number }
  | { type: 'error'; message: string };
