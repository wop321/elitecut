import { mixAudio } from '../engine/audio';
import type { MediaPool } from '../engine/mediaPool';
import { groupWords, lineLength, type Caption } from '../model/captions';
import type { Project, Us } from '../model/types';
import type { TranscribeReply, TranscribeRequest, Word } from './transcribe.worker';

const RATE = 48000;
const DOWN = 3;
const CHUNK_SECONDS = 20;

/** Low-pass filter that keeps what a 16 kHz recording can hold. */
const FILTER = (() => {
  const half = 24;
  const taps = Array.from({ length: half * 2 + 1 }, (_, i) => {
    const x = i - half;
    const cutoff = 0.92 / DOWN;
    const sinc = x ? Math.sin(Math.PI * cutoff * x) / (Math.PI * x) : cutoff;
    return sinc * (0.54 + 0.46 * Math.cos((Math.PI * x) / half));
  });
  const sum = taps.reduce((a, b) => a + b, 0);
  return Float32Array.from(taps, (t) => t / sum);
})();

/** The timeline's sound as 16 kHz mono, which is what speech models hear. */
async function timelineAudio(pool: MediaPool, project: Project, start: Us, end: Us, signal: AbortSignal) {
  const mixed = { ...project, settings: { ...project.settings, sampleRate: RATE } };
  const first = Math.round((start / 1e6) * RATE);
  const total = Math.ceil(((end - start) / 1e6) * (RATE / DOWN));
  const out = new Float32Array(total);
  const half = FILTER.length >> 1;
  const chunk = CHUNK_SECONDS * (RATE / DOWN);
  for (let from = 0; from < total; from += chunk) {
    signal.throwIfAborted();
    const count = Math.min(chunk, total - from);
    // A little sound from both sides, so chunks meet without a click.
    const lead = Math.min(half, first + from * DOWN);
    const frames = lead + count * DOWN + half;
    const mix = await mixAudio(pool, mixed, first + from * DOWN - lead, frames);
    for (let i = 0; i < count; i++) {
      const centre = lead + i * DOWN;
      let sum = 0;
      for (let k = 0; k < FILTER.length; k++) {
        const at = centre + k - half;
        if (at >= 0 && at < frames) sum += (mix[at] + mix[frames + at]) * FILTER[k];
      }
      out[from + i] = sum / 2;
    }
  }
  return out;
}

export interface TranscribeOptions {
  /** Null detects it. */
  language: string | null;
  start: Us;
  end: Us;
  signal: AbortSignal;
  onProgress(stage: 'audio' | 'download' | 'transcribe', value: number): void;
}

/** Turns the timeline's speech into captions, on this computer. */
export async function transcribe(pool: MediaPool, project: Project, options: TranscribeOptions) {
  const { language, start, end, signal, onProgress } = options;
  onProgress('audio', 0);
  const audio = await timelineAudio(pool, project, start, end, signal);
  const worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' });
  try {
    const found = await new Promise<{ words: Word[]; language: string }>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      if (signal.aborted) reject(signal.reason);
      worker.onerror = (e) => reject(new Error(e.message || 'The speech engine stopped'));
      worker.onmessage = ({ data }: MessageEvent<TranscribeReply>) => {
        if (data.type === 'progress') onProgress(data.stage, data.value);
        else if (data.type === 'done') resolve(data);
        else reject(new Error(data.message));
      };
      const baseUrl = new URL(`${import.meta.env.BASE_URL}tinyasr/`, location.href).href;
      const request: TranscribeRequest = { audio, language, baseUrl };
      worker.postMessage(request, [audio.buffer]);
    });
    const at = (seconds: number) => start + Math.round(seconds * 1e6);
    const words = found.words.map((w) => ({ ...w, start: at(w.start), end: at(w.end) }));
    const captions: Caption[] = groupWords(words, lineLength(project.settings));
    return { captions, language: found.language };
  } finally {
    // Ends its helper threads too.
    worker.terminate();
  }
}
