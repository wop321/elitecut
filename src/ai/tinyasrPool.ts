/** Slots of the shared control block. */
export const STEP = { round: 0, count: 1, next: 2, finished: 3, task: 4, context: 5 };

export interface HelperStart {
  module: WebAssembly.Module;
  memory: WebAssembly.Memory;
  control: SharedArrayBuffer;
  stackTop: number;
  tls: number;
}

/** Takes parts of the current step until none are left. */
export function runShare(state: Int32Array, wasm: any) {
  const count = Atomics.load(state, STEP.count);
  const task = Atomics.load(state, STEP.task);
  const context = Atomics.load(state, STEP.context);
  for (let i; (i = Atomics.add(state, STEP.next, 1)) < count; ) wasm.tinyasr_web_task(task, context, i);
}

const STACK = 1 << 20;
const now = () => performance.now() / 1000;

/** Starts TinyASR with helper threads where the page allows them, and on one thread otherwise. */
export async function startTinyAsr(baseUrl: string) {
  const compile = async (name: string) => {
    const reply = await fetch(`${baseUrl}${name}.wasm`);
    if (!reply.ok) throw new Error('The speech engine is missing');
    return WebAssembly.compile(await reply.arrayBuffer());
  };
  if (!self.crossOriginIsolated) {
    const { exports } = await WebAssembly.instantiate(await compile('tinyasr'), { env: { now } });
    return { wasm: exports as any, memory: exports.memory as WebAssembly.Memory, threads: 1, helpers: [] as Worker[] };
  }

  // The faster build needs newer CPU instructions, which some browsers lack.
  const module = await compile('tinyasr-mt-relaxed').catch(() => compile('tinyasr-mt'));
  const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
  const control = new SharedArrayBuffer(24);
  const state = new Int32Array(control);
  const threads = Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2)));
  let wasm: any;
  const parallel_for = (count: number, task: number, context: number) => {
    Atomics.store(state, STEP.count, count);
    Atomics.store(state, STEP.task, task);
    Atomics.store(state, STEP.context, context);
    Atomics.store(state, STEP.next, 0);
    Atomics.store(state, STEP.finished, 0);
    Atomics.add(state, STEP.round, 1);
    Atomics.notify(state, STEP.round);
    runShare(state, wasm);
    for (let done; (done = Atomics.load(state, STEP.finished)) < threads - 1; ) {
      Atomics.wait(state, STEP.finished, done);
    }
  };
  wasm = (await WebAssembly.instantiate(module, { env: { memory, now, parallel_for } })).exports;
  const helpers = await Promise.all(
    Array.from({ length: threads - 1 }, async () => {
      const helper = new Worker(new URL('./tinyasrHelper.worker.ts', import.meta.url), { type: 'module' });
      const start: HelperStart = {
        module,
        memory,
        control,
        stackTop: wasm.tinyasr_alloc(STACK) + STACK,
        tls: wasm.tinyasr_alloc(wasm.__tls_size.value + 16),
      };
      await new Promise((resolve, reject) => {
        helper.onmessage = resolve;
        helper.onerror = (e) => reject(new Error(e.message || 'A speech thread could not start'));
        helper.postMessage(start);
      });
      return helper;
    }),
  );
  return { wasm, memory, threads, helpers };
}
