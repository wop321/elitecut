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
