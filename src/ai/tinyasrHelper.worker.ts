import { STEP, runShare, type HelperStart } from './tinyasrSteps';

/** Shares TinyASR's heavy steps with the thread that runs it. */
self.onmessage = ({ data }: MessageEvent<HelperStart>) => {
  const { module, memory, control, stackTop, tls } = data;
  const env = {
    memory,
    now: () => performance.now() / 1000,
    parallel_for: () => {
      throw new Error('Nested parallel step');
    },
  };
  const wasm = new WebAssembly.Instance(module, { env }).exports as any;
  wasm.__stack_pointer.value = stackTop;
  wasm.__wasm_init_tls(tls);
  const state = new Int32Array(control);
  let seen = Atomics.load(state, STEP.round);
  self.postMessage('ready');
  for (;;) {
    Atomics.wait(state, STEP.round, seen);
    seen = Atomics.load(state, STEP.round);
    runShare(state, wasm);
    Atomics.add(state, STEP.finished, 1);
    Atomics.notify(state, STEP.finished);
  }
};
