import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { loadModel, type OnProgress } from './download';
import { pack, planes, unpack, type WireTensor } from './wire';

// Its helper threads load this file again, so it must not be bundled into a worker.
env.wasm.wasmPaths = { wasm: wasmUrl, mjs: moduleUrl };
// The desktop app's window cannot start those threads, but there this is only a fallback.
env.wasm.numThreads =
  self.crossOriginIsolated && !import.meta.env.TAURI_ENV_PLATFORM ? Math.max(1, Math.min(8, navigator.hardwareConcurrency >> 1)) : 1;

/** Numbers going into or out of a model. */
export interface Values extends Omit<WireTensor, 'name'> {}
export type Tensors = Record<string, Values>;
export interface Model {
  /** With `want`, only those results are sure to have their data. The rest can still go into another model. */
  run(inputs: Tensors, want?: string[]): Promise<Tensors>;
}

/** The engine no longer has a result that it kept, so it has to be worked out again. */
export class Forgotten extends Error {}

/** The Rust engine of the desktop app. Web browsers have none. */
const ENGINE = import.meta.env.TAURI_ENV_PLATFORM ? 'http://engine.localhost/' : null;
let found: Promise<boolean> | undefined;
const hasEngine = () =>
  (found ??= ENGINE ? fetch(ENGINE).then((r) => r.ok, () => false) : Promise.resolve(false));

async function openLocal(key: string, graph: Uint8Array<ArrayBuffer>, weights?: Uint8Array<ArrayBuffer>) {
  const at = (path: string) => `${ENGINE}${path}?key=${encodeURIComponent(key)}`;
  const load = async () => {
    if ((await fetch(at('model'))).ok) return;
    const size = new Uint8Array(BigUint64Array.of(BigInt(graph.length)).buffer);
    const reply = await fetch(at('load'), { method: 'POST', body: new Blob([size, graph, ...(weights ? [weights] : [])]) });
    if (!reply.ok) throw new Error(`The local engine could not load a model (${reply.status})`);
  };
  await load();
  return async (inputs: Tensors, want?: string[]): Promise<Tensors> => {
    const body = pack(
      Object.entries(inputs).map(([name, { data, ...rest }]) => (rest.id ? { name, ...rest } : { name, ...rest, data })),
    );
    const url = at('run') + (want ? `&want=${want}` : '');
    const send = () => fetch(url, { method: 'POST', body });
    let reply = await send();
    if (reply.status === 404) {
      // It gave its memory back after a break.
      await load();
      reply = await send();
    }
    if (reply.status === 409) throw new Forgotten();
    if (!reply.ok) throw new Error(`The local engine failed (${reply.status})`);
    return Object.fromEntries(unpack(await reply.arrayBuffer()).map(({ name, ...rest }) => [name, rest]));
  };
}

/** Opens a model natively if this computer's engine is running, or else in the browser. */
export async function openModel(url: string, part: () => OnProgress, weightsUrl?: string): Promise<() => Promise<Model>> {
  const [graph, weights] = await Promise.all([
    loadModel(url, part()),
    weightsUrl ? loadModel(weightsUrl, part()) : undefined,
  ]);
  return async () => {
    let browser: Promise<InferenceSession> | undefined;
    const inBrowser = () =>
      (browser ??= InferenceSession.create(graph, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
        ...(weights && { externalData: [{ path: weightsUrl!.split('/').at(-1)!, data: weights }] }),
      }));
    let local: Awaited<ReturnType<typeof openLocal>> | null = null;
    const giveUp = (e: unknown) => {
      console.warn('The local engine stopped, so this runs in the browser', e);
      local = null;
    };
    if (await hasEngine()) local = await openLocal(url, graph, weights).catch((e) => (giveUp(e), null));
    if (!local) await inBrowser();
    return {
      run: async (inputs, want) => {
        if (local) {
          try {
            return await local(inputs, want);
          } catch (e) {
            if (e instanceof Forgotten) throw e;
            giveUp(e);
          }
        }
        const tensors = Object.entries(inputs).map(([name, { type, data, dims }]) => {
          if (!data) throw new Forgotten();
          const numbers = type === 'picture' ? planes(data as Uint8ClampedArray) : (data as Float32Array);
          return [name, new Tensor(type === 'picture' ? 'float32' : type, numbers, dims)];
        });
        return (await (await inBrowser()).run(Object.fromEntries(tensors))) as unknown as Tensors;
      },
    };
  };
}
