import type { Project } from '../../model/types';

export interface ExportRequest {
  type: 'start';
  project: Project;
  files: [assetId: string, file: File][];
  width: number;
  height: number;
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
  | { type: 'progress'; frame: number; total: number }
  | { type: 'done'; buffer: ArrayBuffer; mimeType: string }
  | { type: 'error'; message: string };
