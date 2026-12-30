import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { loadModel, sumProgress } from './download';
import { createPronouncer } from './pronounce';
import { createSpeller } from './spelling';

export interface SpeakRequest {
  text: string;
  /** Name of a voice in the voice file. */
  voice: string;
  /** Above 1 speaks faster. */
  speed: number;
}

export type SpeakReply =
  | { type: 'progress'; stage: 'download' | 'speak'; value: number }
  /** Mono sound at SPEECH_RATE. */
  | { type: 'done'; audio: Float32Array<ArrayBuffer> }
  | { type: 'error'; message: string };

const post = (m: SpeakReply, transfer: Transferable[] = []) => self.postMessage(m, { transfer });

const MODEL = 'https://huggingface.co/KittenML/kitten-tts-2-nano/resolve/0843ae614780b04e4260c91b601e374c4b81250d/';
const WORDS = 'https://raw.githubusercontent.com/hexgrad/misaki/e820629b96334db28227df37f280e4836d46fadb/misaki/data/';
const RATE = 24000;
const STYLE = 256;
const END_TOKEN = 10;
/** Silence between pieces of a paragraph, and between paragraphs, in seconds. */
const GAP = 0.15;
const PARAGRAPH_GAP = 0.45;

env.wasm.wasmPaths = { wasm: wasmUrl, mjs: moduleUrl };
env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency >> 1)) : 1;

/** Reads a .npz file: an uncompressed zip with one array for each voice. */
function readVoices(file: Uint8Array<ArrayBuffer>) {
  const view = new DataView(file.buffer);
  const voices = new Map<string, Float32Array>();
  let at = 0;
  while (at + 30 < file.length && view.getUint32(at, true) === 0x04034b50) {
    const nameLength = view.getUint16(at + 26, true);
    const name = new TextDecoder().decode(file.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    let size = view.getUint32(at + 18, true);
    // Large-file zips keep the size in an extra field.
    if (size === 0xffffffff) size = Number(view.getBigUint64(at + 30 + nameLength + 12, true));
    const data = start + 10 + view.getUint16(start + 8, true);
    voices.set(name.replace('.npy', ''), new Float32Array(file.slice(data, start + size).buffer));
    at = start + size;
  }
  return voices;
}

async function load() {
  const part = sumProgress((value) => post({ type: 'progress', stage: 'download', value }));
  const json = async (url: string) => JSON.parse(new TextDecoder().decode(await loadModel(url, part())));
  const [model, voices, vocab, names, speller, gold, silver] = await Promise.all([
    loadModel(`${MODEL}kitten_tts_2_nano_en.onnx`, part()),
    loadModel(`${MODEL}voices_en.npz`, part()),
    json(`${MODEL}vocab.json`),
    json(`${MODEL}g2p/cmu_misaki_us.json`),
    loadModel(`${MODEL}g2p/g2p_bart_en_us/model.safetensors`, part()),
    json(`${WORDS}us_gold.json`),
    json(`${WORDS}us_silver.json`),
  ]);
  return {
    session: await InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
    voices: readVoices(voices),
    vocab: vocab as Record<string, number>,
    pronounce: createPronouncer({ gold, silver, names, guess: createSpeller(speller) }),
  };
}

let engine: ReturnType<typeof load> | null = null;

async function speak({ text, voice, speed }: SpeakRequest) {
  engine ??= load();
  const { session, voices, vocab, pronounce } = await engine.catch((e) => {
    engine = null;
    throw e;
  });
  const styles = voices.get(voice);
  if (!styles) throw new Error('This voice is missing');
  const pieces = text.split(/\n+/).flatMap((paragraph) =>
    pronounce(paragraph).map((sounds, i) => ({ sounds, gap: i ? GAP : PARAGRAPH_GAP })),
  );
  if (!pieces.length) throw new Error('There is nothing to say. This voice only reads English');
  const parts: Float32Array[] = [];
  const total = pieces.reduce((sum, p) => sum + p.sounds.length, 0);
  let said = 0;
  for (const [i, { sounds, gap }] of pieces.entries()) {
    post({ type: 'progress', stage: 'speak', value: said / total });
    const ids = [0, ...[...sounds].flatMap((c) => vocab[c] ?? []), END_TOKEN, 0];
    // Each voice has one style for every text length.
    const row = Math.min(ids.length - 1, styles.length / STYLE - 1);
    const result = await session.run({
      input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new Tensor('float32', styles.slice(row * STYLE, (row + 1) * STYLE), [1, STYLE]),
      speed: new Tensor('float32', Float32Array.of(speed), [1]),
    });
    const wave = result[session.outputNames[0]].data as Float32Array;
    const lengths = Array.from(result[session.outputNames[1]].data as BigInt64Array, Number);
    // The first and last symbols are silence, which the gaps replace.
    const step = Math.max(1, Math.round(wave.length / lengths.reduce((a, b) => a + b, 0)));
    const lead = i ? Math.max(0, lengths[0] - 1) * step : 0;
    const trail = Math.max(0, lengths.at(-1)! - 1) * step;
    const cut = lead + trail + step < wave.length ? wave.slice(lead, wave.length - trail) : wave.slice();
    const fade = Math.min(120, cut.length >> 3);
    for (let k = 0; k < fade; k++) {
      cut[k] *= k / fade;
      cut[cut.length - 1 - k] *= k / fade;
    }
    if (i) parts.push(new Float32Array(Math.round(gap * RATE)));
    parts.push(cut);
    said += sounds.length;
  }
  const audio = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    audio.set(p, at);
    at += p.length;
  }
  post({ type: 'done', audio }, [audio.buffer]);
}

self.onmessage = ({ data }: MessageEvent<SpeakRequest>) => {
  speak(data).catch((e) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
};
