/** How numbers travel between the page and the desktop app's engine: a JSON list, then the raw data. The other side is src-tauri/src/wire.rs. */
export interface WireTensor {
  name: string;
  /** A picture is sent as RGBA bytes, since the numbers made from it are three times the size. */
  type: 'float32' | 'int64' | 'picture';
  dims: readonly number[];
  /** Left out when the engine still has it, under `id`. */
  data?: Float32Array | BigInt64Array | Uint8ClampedArray;
  id?: string;
}

const round8 = (n: number) => Math.ceil(n / 8) * 8;

export function pack(tensors: WireTensor[]): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(
    JSON.stringify(tensors.map(({ data, ...rest }) => ({ ...rest, bytes: data?.byteLength ?? -1 }))),
  );
  const start = round8(4 + head.length);
  const out = new Uint8Array(tensors.reduce((sum, t) => sum + round8(t.data?.byteLength ?? 0), start));
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let at = start;
  for (const { data } of tensors) {
    if (!data) continue;
    out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
    at += round8(data.byteLength);
  }
  return out;
}

export function unpack(buffer: ArrayBuffer): WireTensor[] {
  const length = new DataView(buffer).getUint32(0, true);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as (WireTensor & { bytes: number })[];
  let at = round8(4 + length);
  return list.map(({ bytes, ...tensor }) => {
    if (bytes < 0) return tensor;
    const from = at;
    at += round8(bytes);
    const data =
      tensor.type === 'int64' ? new BigInt64Array(buffer, from, bytes / 8)
      : tensor.type === 'picture' ? new Uint8ClampedArray(buffer, from, bytes)
      : new Float32Array(buffer, from, bytes / 4);
    return { ...tensor, data };
  });
}

const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

/** RGBA bytes as the three colour planes that picture models read. */
export function planes(pixels: Uint8ClampedArray): Float32Array<ArrayBuffer> {
  const count = pixels.length / 4;
  const out = new Float32Array(count * 3);
  for (let c = 0; c < 3; c++) {
    const scale = 1 / 255 / SPREAD[c];
    const shift = MEAN[c] / SPREAD[c];
    for (let i = 0, k = c * count; i < count; i++) out[k + i] = pixels[i * 4 + c] * scale - shift;
  }
  return out;
}
