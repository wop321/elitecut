import { EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource } from 'mediabunny';
import type { Project, Us } from '../../model/types';
import type { MediaPool } from '../mediaPool';
import { isUntouched, layersAt } from '../renderGraph';
import {
  buildAvcConfig,
  isIdr,
  longerPpsId,
  parseAvcConfig,
  ppsId,
  renumberConfig,
  renumberPacket,
  spsId,
  type AvcConfig,
} from './h264';

/** Shorter stretches are not worth copying. */
const MIN_COPY = 4;
const TOLERANCE: Us = 1000;

interface Source {
  assetId: string;
  sink: EncodedPacketSink;
  config: VideoDecoderConfig;
  avc: AvcConfig;
  /** Packets in decode order. `rank` is the position in display order. */
  packets: { packet: EncodedPacket; rank: number }[];
  /** Display order: timestamps, and where each frame sits in decode order. */
  times: Us[];
  order: number[];
  family: number;
}

export type Segment =
  | { type: 'encode'; from: number; count: number }
  | { type: 'copy'; from: number; count: number; source: Source; first: number };

/** Opens a source whose video can be copied as it is, or returns null. */
async function openSource(
  pool: MediaPool,
  assetId: string,
  width: number,
  height: number,
): Promise<Source | null> {
  const track = await pool.videoTrack(assetId);
  if (!track || (await track.getCodec()) !== 'avc') return null;
  const [w, h, codedW, codedH, rotation, config, color] = await Promise.all([
    track.getDisplayWidth(),
    track.getDisplayHeight(),
    track.getCodedWidth(),
    track.getCodedHeight(),
    track.getRotation(),
    track.getDecoderConfig(),
    track.getColorSpace(),
  ]);
  if (w !== width || h !== height || codedW !== w || codedH !== h || rotation) return null;
  // Frames we encode are BT.709; copying anything else would shift colours at cuts.
  if (color.fullRange || !['bt709', null, undefined].includes(color.matrix)) return null;
  if (!['bt709', null, undefined].includes(color.transfer)) return null;
  if (!config?.description) return null;
  const d = config.description;
  const bytes = ArrayBuffer.isView(d)
    ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
    : new Uint8Array(d as ArrayBuffer);
  const avc = parseAvcConfig(bytes);
  if (avc.lengthSize !== 4 || ![66, 77, 100].includes(avc.profile)) return null;

  const sink = new EncodedPacketSink(track);
  const packets: Source['packets'] = [];
  for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true })) {
    packets.push({ packet, rank: 0 });
  }
  const order = packets
    .map((_, i) => i)
    .sort((a, b) => packets[a].packet.timestamp - packets[b].packet.timestamp);
  order.forEach((index, rank) => (packets[index].rank = rank));
  const times = order.map((i) => packets[i].packet.microsecondTimestamp);
  return { assetId, sink, config, avc, packets, times, order, family: 0 };
}

/** Index of the last frame shown at or before `time`. */
function frameIndex(times: Us[], time: Us): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= time + TOLERANCE) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Splits the export into stretches to copy and stretches to encode. A copy starts
 * on a key frame and stops where every frame it needs has already been included.
 */
export async function planSegments(
  pool: MediaPool,
  project: Project,
  total: number,
  timeAt: (frame: number) => Us,
  width: number,
  height: number,
): Promise<Segment[]> {
  const sources = new Map<string, Source | null>();
  const mapped: ({ source: Source; rank: number } | null)[] = [];
  for (let i = 0; i < total; i++) {
    const layers = layersAt(project, timeAt(i));
    const [layer] = layers;
    mapped[i] = null;
    if (layers.length !== 1 || layer.asset?.kind !== 'video' || !isUntouched(layer)) continue;
    const { id } = layer.asset;
    let source = sources.get(id);
    if (source === undefined) {
      source = await openSource(pool, id, width, height);
      sources.set(id, source);
    }
    if (source) mapped[i] = { source, rank: frameIndex(source.times, layer.sourceTime) };
  }

  const segments: Segment[] = [];
  const encode = (from: number, count: number) => {
    const last = segments.at(-1);
    if (last?.type === 'encode') last.count += count;
    else segments.push({ type: 'encode', from, count });
  };

  for (let i = 0; i < total; ) {
    const start = mapped[i];
    const first = start ? start.source.order[start.rank] : -1;
    if (!start || start.source.packets[first].packet.type !== 'key') {
      encode(i++, 1);
      continue;
    }
    const { source, rank } = start;
    let run = 1;
    while (mapped[i + run]?.source === source && mapped[i + run]!.rank === rank + run) run++;

    let count = 0;
    let highest = rank;
    for (let k = 0; k < run && first + k < source.packets.length; k++) {
      const p = source.packets[first + k];
      if (p.rank < rank || (k > 0 && p.packet.type === 'key')) break;
      highest = Math.max(highest, p.rank);
      if (highest === rank + k) count = k + 1;
    }
    const full = count >= MIN_COPY && (await source.sink.getKeyPacket(source.packets[first].packet.timestamp));
    if (full && isIdr(full.data)) {
      segments.push({ type: 'copy', from: i, count, source, first });
      i += count;
    } else encode(i++, 1);
  }
  return segments;
}

export const copiedFrames = (segments: Segment[]) =>
  segments.reduce((n, s) => n + (s.type === 'copy' ? s.count : 0), 0);

const LEVELS: [macroblocksPerSecond: number, level: string][] = [
  [245_760, '28'],
  [522_240, '2a'],
  [983_040, '33'],
  [2_073_600, '34'],
];

export interface SmartOptions {
  segments: Segment[];
  output: EncodedVideoPacketSource;
  canvas: OffscreenCanvas;
  fps: number;
  bitrate: number;
  hardwareAcceleration: HardwareAcceleration;
  /** Draws a frame of the timeline to the canvas. */
  draw(frame: number): Promise<void>;
  /** Called when frames are skipped, so decoders can be let go. */
  skip(): void;
  onFrame(done: number): void;
}

/** Writes the video track, copying where the plan allows. */
export async function writeSmart(o: SmartOptions) {
  const { canvas, fps } = o;
  let failure: unknown = null;
  let chunks: EncodedPacket[] = [];
  let description: Uint8Array | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      chunks.push(EncodedPacket.fromEncodedChunk(chunk));
      const d = meta?.decoderConfig?.description;
      if (!d) return;
      const next = new Uint8Array(d as ArrayBuffer).slice();
      if (description && next.join() !== description.join()) {
        failure = new Error('The encoder changed its settings part-way');
      }
      description = next;
    },
    error: (e) => (failure = e),
  });
  const rate = Math.ceil(canvas.width / 16) * Math.ceil(canvas.height / 16) * fps;
  const level = LEVELS.find(([max]) => rate <= max)?.[1] ?? '34';
  encoder.configure({
    codec: `avc1.6400${level}`,
    width: canvas.width,
    height: canvas.height,
    framerate: fps,
    bitrate: o.bitrate,
    hardwareAcceleration: o.hardwareAcceleration,
    avc: { format: 'avc' },
  });

  const encodeCanvas = async (frame: number, keyFrame: boolean) => {
    const video = new VideoFrame(canvas, {
      timestamp: Math.round((frame * 1e6) / fps),
      duration: Math.round(1e6 / fps),
    });
    encoder.encode(video, { keyFrame });
    video.close();
    while (encoder.encodeQueueSize > 4) {
      await new Promise((r) => encoder.addEventListener('dequeue', r, { once: true }));
    }
  };

  try {
    // The track header lists every stream's settings, so learn the encoder's first.
    await encodeCanvas(0, true);
    await encoder.flush();
    if (failure || !description) throw failure ?? new Error('The encoder gave no settings');
    chunks = [];

    const families: { key: string; avc: AvcConfig }[] = [];
    let sample!: VideoDecoderConfig;
    for (const s of o.segments) {
      if (s.type !== 'copy') continue;
      sample ??= s.source.config;
      const key = JSON.stringify([s.source.avc.sps, s.source.avc.pps]);
      let index = families.findIndex((f) => f.key === key);
      if (index < 0) index = families.push({ key, avc: s.source.avc }) - 1;
      s.source.family = index;
    }
    const encoderFamily = families.push({ key: 'encoder', avc: parseAvcConfig(description) }) - 1;
    const used = new Set(families[0].avc.sps.map(spsId));
    const free = Array.from({ length: 32 }, (_, i) => i).filter((i) => !used.has(i));
    const taken = new Set(families[0].avc.pps.map(ppsId));
    for (const [i, f] of families.entries()) {
      if (i && f.avc.pps.some((p) => taken.has(longerPpsId(ppsId(p), i)))) {
        throw new Error('H.264 settings clash');
      }
    }
    const merged = buildAvcConfig(
      families.map((f, i) => (i ? renumberConfig(f.avc, i, free) : f.avc)),
    );
    const meta = { decoderConfig: { ...sample, description: merged } };

    const write = (packet: EncodedPacket, family: number, timestamp: number) =>
      o.output.add(
        packet.clone({
          data: family ? renumberPacket(packet.data, family) : packet.data,
          timestamp,
          duration: 1 / fps,
        }),
        meta,
      );
    const writeEncoded = async () => {
      if (failure) throw failure;
      const ready = chunks;
      chunks = [];
      for (const c of ready) await write(c, encoderFamily, c.timestamp);
    };

    let done = 0;
    for (const s of o.segments) {
      if (s.type === 'encode') {
        for (let i = 0; i < s.count; i++) {
          await o.draw(s.from + i);
          await encodeCanvas(s.from + i, i % Math.round(fps * 2) === 0);
          await writeEncoded();
          o.onFrame(++done);
        }
        await encoder.flush();
        await writeEncoded();
        continue;
      }
      o.skip();
      const { source, first } = s;
      const base = source.packets[first].rank;
      let k = 0;
      const start = await source.sink.getKeyPacket(source.packets[first].packet.timestamp);
      const end = source.packets[first + s.count]?.packet;
      for await (const packet of source.sink.packets(start!, end)) {
        if (k >= s.count) break;
        const frame = s.from + source.packets[first + k].rank - base;
        await write(packet, source.family, frame / fps);
        k++;
        o.onFrame(++done);
      }
      if (k !== s.count) throw new Error('Some source frames could not be read');
    }
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}
