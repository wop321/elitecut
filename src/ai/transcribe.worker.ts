import { loadModel, sumProgress } from './download';
import { LANGUAGES, findLanguage } from './languages';
import { startTinyAsr } from './tinyasrPool';

export interface Word {
  text: string;
  /** Seconds. */
  start: number;
  end: number;
  /** Written without a space before it. */
  join?: boolean;
}

export interface TranscribeRequest {
  /** 16 kHz mono. */
  audio: Float32Array;
  /** Null detects it. */
  language: string | null;
  baseUrl: string;
}

export type TranscribeReply =
  | { type: 'progress'; stage: 'download' | 'transcribe'; value: number }
  | { type: 'done'; words: Word[]; language: string }
  | { type: 'error'; message: string };

/** A fixed revision, so a changed upload can never reach the app unnoticed. */
const MODELS = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models/';
/**
 * The English model leaves "Thanks for watching" out, even when it is clearly said.
 * Naming the phrase brings it back, and adds nothing to silence, noise or other speech.
 */
const HINTS: Record<string, string> = { en: 'Thanks for watching' };

const post = (m: TranscribeReply) => self.postMessage(m);
const CHUNK = 16000 * (10);

async function transcribe({ audio, language, baseUrl }: TranscribeRequest) {
  const { wasm, memory, threads, helpers } = await startTinyAsr(baseUrl);
  // Memory can grow and move, so views are made fresh each time.
  const bytes = () => new Uint8Array(memory.buffer);
  const put = (data: Uint8Array) => {
    const at = wasm.tinyasr_alloc(data.length);
    bytes().set(data, at);
    return at;
  };
  const text = (at: number) => {
    if (!at) return '';
    const view = bytes();
    // slice copies, since text cannot be decoded from shared memory.
    return new TextDecoder().decode(view.slice(at, view.indexOf(0, at)));
  };
  const str = (s: string) => put(new TextEncoder().encode(`${s}\0`));
  const ERROR = 512;
  const error = put(new Uint8Array(ERROR));
  const part = sumProgress((value) => post({ type: 'progress', stage: 'download', value }));
  const load = (name: string) => loadModel(`${MODELS}${name}.gz`, part());

  try {
    let code = language;
    if (!code) {
      const [model, vad] = await Promise.all([load('tinylid.bin'), load('silero_vad.onnx')]);
      const at = put(model);
      const lid = wasm.tinylid_load(at, model.length);
      wasm.tinyasr_dealloc(at, model.length);
      if (!lid) throw new Error('The language detector could not start');
      if (threads > 1) wasm.tinylid_set_parallel_for(lid, wasm.tinyasr_web_parallel_for(), 0, threads);
      wasm.tinylid_set_vad(lid, put(vad), vad.length);
      const length = Math.min(audio.length, 16000 * 90);
      const sample = put(new Uint8Array(audio.buffer, audio.byteOffset, length * 4));
      const out = put(new Uint8Array(32));
      const found = wasm.tinylid_detect(
        lid, sample, length, str(LANGUAGES.map((l) => l.code).join(',')), out, 32, put(new Uint8Array(4)),
      );
      code = found === 1 ? text(out) : 'en';
      wasm.tinylid_free(lid);
    }
    const chosen = findLanguage(code) ?? findLanguage(code.split('-')[0]);
    if (!chosen) throw new Error(`There is no speech model for "${code}"`);

    const [model, vad] = await Promise.all([load(`${chosen.pack}.tzf`), load('silero_vad.onnx')]);
    const [m, v] = [put(model), put(vad)];
    const models = wasm.tinyasr_load(m, model.length, v, vad.length, error, ERROR);
    wasm.tinyasr_dealloc(m, model.length);
    wasm.tinyasr_dealloc(v, vad.length);
    if (!models) throw new Error(text(error));
    if (threads > 1) wasm.tinyasr_set_parallel_for(models, wasm.tinyasr_web_parallel_for(), 0, threads);
    const file = wasm.tinyasr_file_new(models, str(chosen.code), 0, error, ERROR);
    if (!file) throw new Error(text(error));

    const hint = HINTS[chosen.code];
    if (hint) wasm.tinyasr_file_set_context(file, str(hint), 0, 0, 0);

    const words: Word[] = [];
    const drain = () => {
      for (let at; (at = wasm.tinyasr_file_next(file)); ) words.push(...JSON.parse(text(at)));
    };
    const buffer = wasm.tinyasr_alloc(CHUNK * 4);
    for (let i = 0; i < audio.length; i += CHUNK) {
      const part = audio.subarray(i, i + CHUNK);
      new Float32Array(memory.buffer, buffer, part.length).set(part);
      wasm.tinyasr_file_push(file, buffer, part.length);
      drain();
      post({ type: 'progress', stage: 'transcribe', value: Math.min(1, (i + CHUNK) / audio.length) });
    }
    wasm.tinyasr_file_finish(file);
    drain();
    post({ type: 'done', words, language: chosen.code });
  } finally {
    for (const h of helpers) h.terminate();
  }
}

self.onmessage = ({ data }: MessageEvent<TranscribeRequest>) => {
  transcribe(data).catch((e) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
};
