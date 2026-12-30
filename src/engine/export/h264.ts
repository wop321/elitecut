/**
 * Lets H.264 streams from different encoders share one MP4 track.
 *
 * Each stream refers to its settings (SPS and PPS) by number, and most use
 * number 0. To mix streams, all but one are renumbered. The slice data is never
 * re-encoded: a new PPS number is chosen whose code is exactly 8 bits longer
 * than the old one, so everything after it keeps its bit alignment.
 */

export interface AvcConfig {
  profile: number;
  compatibility: number;
  level: number;
  lengthSize: number;
  sps: Uint8Array[];
  pps: Uint8Array[];
  /** High-profile fields that follow the parameter sets. */
  extension: Uint8Array;
}

export function parseAvcConfig(data: Uint8Array): AvcConfig {
  let at = 5;
  const sets = (count: number) =>
    Array.from({ length: count }, () => {
      const size = (data[at] << 8) | data[at + 1];
      const set = data.slice(at + 2, at + 2 + size);
      at += 2 + size;
      return set;
    });
  const sps = sets(data[at++] & 31);
  const pps = sets(data[at++]);
  return {
    profile: data[1],
    compatibility: data[2],
    level: data[3],
    lengthSize: (data[4] & 3) + 1,
    sps,
    pps,
    extension: data.slice(at),
  };
}

export function buildAvcConfig(configs: AvcConfig[]): Uint8Array {
  // The header describes the most demanding stream.
  const top = configs.reduce((a, b) => (b.profile > a.profile ? b : a));
  const sps = configs.flatMap((c) => c.sps);
  const pps = configs.flatMap((c) => c.pps);
  if (sps.length > 31 || pps.length > 255) throw new Error('Too many H.264 parameter sets');
  const set = (s: Uint8Array) => [s.length >> 8, s.length & 255, ...s];
  return new Uint8Array([
    1,
    top.profile,
    top.compatibility,
    Math.max(...configs.map((c) => c.level)),
    0xff,
    0xe0 | sps.length,
    ...sps.flatMap(set),
    pps.length,
    ...pps.flatMap(set),
    ...top.extension,
  ]);
}

/** Removes emulation-prevention bytes. */
function unescape(nal: Uint8Array): Uint8Array {
  const out = new Uint8Array(nal.length);
  let n = 0;
  let zeros = 0;
  for (const b of nal) {
    if (zeros >= 2 && b === 3) {
      zeros = 0;
      continue;
    }
    out[n++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, n);
}

function escape(rbsp: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(rbsp.length * 1.5) + 1);
  let n = 0;
  let zeros = 0;
  for (const b of rbsp) {
    if (zeros >= 2 && b <= 3) {
      out[n++] = 3;
      zeros = 0;
    }
    out[n++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out.slice(0, n);
}

const bitAt = (d: Uint8Array, i: number) => (d[i >> 3] >> (7 - (i & 7))) & 1;

/** Reads an unsigned Exp-Golomb number at bit `at`. */
function readUe(d: Uint8Array, at: number): { value: number; end: number } {
  let zeros = 0;
  while (!bitAt(d, at + zeros)) if (++zeros > 31) throw new Error('Damaged H.264 data');
  let value = 0;
  for (let i = 0; i <= zeros; i++) value = value * 2 + bitAt(d, at + zeros + i);
  return { value: value - 1, end: at + zeros * 2 + 1 };
}

function ueBits(value: number): number[] {
  const binary = (value + 1).toString(2);
  return [...'0'.repeat(binary.length - 1), ...binary].map(Number);
}

/** Replaces bits [from, to) of a parameter set and renews its trailing bits. */
function spliceSet(d: Uint8Array, from: number, to: number, bits: number[]): Uint8Array {
  let stop = d.length * 8 - 1;
  while (!bitAt(d, stop)) stop--;
  const all: number[] = [];
  for (let i = 0; i < from; i++) all.push(bitAt(d, i));
  all.push(...bits);
  for (let i = to; i <= stop; i++) all.push(bitAt(d, i));
  const out = new Uint8Array(Math.ceil(all.length / 8));
  all.forEach((b, i) => (out[i >> 3] |= b << (7 - (i & 7))));
  return out;
}

export const spsId = (nal: Uint8Array) => readUe(unescape(nal.subarray(0, 24)), 32).value;
export const ppsId = (nal: Uint8Array) => readUe(unescape(nal), 8).value;

function renumberSps(nal: Uint8Array, id: number): Uint8Array {
  const d = unescape(nal);
  return escape(spliceSet(d, 32, readUe(d, 32).end, ueBits(id)));
}

function renumberPps(nal: Uint8Array, id: number, sps: (old: number) => number): Uint8Array {
  const d = unescape(nal);
  const own = readUe(d, 8);
  const ref = readUe(d, own.end);
  return escape(spliceSet(d, 8, ref.end, [...ueBits(id), ...ueBits(sps(ref.value))]));
}

/** A PPS number whose code is 8 bits longer than that of `old`. */
export function longerPpsId(old: number, family: number): number {
  const size = 2 ** Math.floor(Math.log2(old + 1)); // numbers sharing the old code length
  const id = size * 16 + (family - 1) * size + (old + 1 - size) - 1;
  if (family > 15 || id > 255) throw new Error('Too many H.264 streams to combine');
  return id;
}

function renumberSlice(nal: Uint8Array, family: number): Uint8Array {
  const d = unescape(nal);
  const type = readUe(d, readUe(d, 8).end);
  const pps = readUe(d, type.end);
  const bits = ueBits(longerPpsId(pps.value, family));
  const out = new Uint8Array(d.length + 1);
  const byte = pps.end >> 3;
  out.set(d.subarray(0, byte + 1));
  out.set(d.subarray(byte), byte + 1);
  // Rewrite the bits from the number up to where whole bytes line up again.
  const write = (i: number, b: number) => {
    const mask = 1 << (7 - (i & 7));
    if (b) out[i >> 3] |= mask;
    else out[i >> 3] &= ~mask;
  };
  bits.forEach((b, i) => write(type.end + i, b));
  return escape(out);
}

/** Renumbers a stream's settings. Families count up from 1; 0 means untouched. */
export function renumberConfig(c: AvcConfig, family: number, freeSpsIds: number[]): AvcConfig {
  const map = new Map(c.sps.map((s) => [spsId(s), freeSpsIds.shift()!]));
  return {
    ...c,
    sps: c.sps.map((s) => renumberSps(s, map.get(spsId(s))!)),
    pps: c.pps.map((s) => renumberPps(s, longerPpsId(ppsId(s), family), (old) => map.get(old)!)),
  };
}

export function* nalUnits(packet: Uint8Array): Generator<Uint8Array> {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  for (let at = 0; at + 4 <= packet.length; ) {
    const size = view.getUint32(at);
    yield packet.subarray(at + 4, at + 4 + size);
    at += 4 + size;
  }
}

export const isIdr = (packet: Uint8Array) => [...nalUnits(packet)].some((n) => (n[0] & 31) === 5);

export function renumberPacket(packet: Uint8Array, family: number): Uint8Array {
  const out: Uint8Array[] = [];
  for (const nal of nalUnits(packet)) {
    const type = nal[0] & 31;
    if (type === 1 || type === 5) out.push(renumberSlice(nal, family));
    // Types 6 to 8 refer to the old numbers; 14 is an optional prefix some encoders add.
    else if (type === 6 || type === 7 || type === 8 || type === 14) continue;
    else if (type === 9 || type === 12) out.push(nal);
    else throw new Error(`Unsupported H.264 data (type ${type})`);
  }
  const result = new Uint8Array(out.reduce((n, s) => n + 4 + s.length, 0));
  const view = new DataView(result.buffer);
  let at = 0;
  for (const nal of out) {
    view.setUint32(at, nal.length);
    result.set(nal, at + 4);
    at += 4 + nal.length;
  }
  return result;
}
