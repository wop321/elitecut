import type { SpeakReply, SpeakRequest } from './speak.worker';

export const SPEECH_RATE = 24000;

export const VOICES = [
  { id: 'eleanor', name: 'Eleanor', about: 'somber' },
  { id: 'martha', name: 'Martha', about: 'weathered' },
  { id: 'serena', name: 'Serena', about: 'gentle' },
  { id: 'iris', name: 'Iris', about: 'hushed' },
  { id: 'grace', name: 'Grace', about: 'soothing' },
  { id: 'edith', name: 'Edith', about: 'elderly, soft' },
  { id: 'danny', name: 'Danny', about: 'cheerful' },
  { id: 'max', name: 'Max', about: 'energetic' },
  { id: 'otis', name: 'Otis', about: 'rumbling' },
  { id: 'vincent', name: 'Vincent', about: 'hushed' },
];

/** Mono sound as a 16-bit WAV file. */
export function wavFile(audio: Float32Array, name: string): File {
  const view = new DataView(new ArrayBuffer(44 + audio.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + audio.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_RATE, true);
  view.setUint32(28, SPEECH_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, audio.length * 2, true);
  audio.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  return new File([view.buffer], name, { type: 'audio/wav' });
}

/** Speaks text on this computer. The engine stays loaded until `close`. */
export function createVoice() {
  let worker: Worker | null = null;
  let stop: ((reason: Error) => void) | null = null;
  const close = () => {
    worker?.terminate();
    worker = null;
    stop?.(new DOMException('Cancelled', 'AbortError'));
    stop = null;
  };
  const speak = (request: SpeakRequest, onProgress: (stage: 'download' | 'speak', value: number) => void) =>
    new Promise<Float32Array<ArrayBuffer>>((resolve, reject) => {
      worker ??= new Worker(new URL('./speak.worker.ts', import.meta.url), { type: 'module' });
      stop = reject;
      worker.onerror = (e) => {
        reject(new Error(e.message || 'The voice engine stopped'));
        close();
      };
      worker.onmessage = ({ data }: MessageEvent<SpeakReply>) => {
        if (data.type === 'progress') onProgress(data.stage, data.value);
        else if (data.type === 'done') resolve(data.audio);
        else reject(new Error(data.message));
      };
      worker.postMessage(request);
    });
  return { speak, close };
}
