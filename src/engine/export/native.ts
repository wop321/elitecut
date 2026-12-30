import { EncodedPacketSink } from 'mediabunny';
import { ENGINE, hasEngine } from '../../ai/engine';
import { frameTime } from '../../model/ops';
import type { Us } from '../../model/types';
import { Compositor, type DrawItem } from '../compositor';
import { imageFrame, type Frame } from '../frames';
import type { MediaPool } from '../mediaPool';
import { layersAt } from '../renderGraph';
import type { ExportRequest, VideoFormat } from './protocol';
import { Recorder, type FrameSteps, type OpenStream } from './recorder';

/** The encoder's quantiser: lower is better. The same numbers that the page's encoder uses. */
const QUANTIZER = { low: 35, medium: 29, high: 22 };
const AUDIO_BITRATE = { low: 96_000, medium: 128_000, high: 192_000 };
const FORMATS: VideoFormat[] = ['avc', 'hevc'];
/** Frames sent at a time. */
const BATCH = 15;
const AUDIO_CHUNK_SECONDS = 5;
const PIECES = 16;
const PIECE = 4096;
const UPLOAD = 16 << 20;

export interface Saved {
  name: string;
  size: number;
}

export const canRenderNatively = async (format: VideoFormat) => FORMATS.includes(format) && (await hasEngine());

async function call(path: string, body?: BodyInit): Promise<Response> {
  const reply = await fetch(`${ENGINE}export/${path}`, body === undefined ? {} : { method: 'POST', body });
  if (!reply.ok && reply.status !== 404) throw new Error((await reply.text()) || `Export engine error ${reply.status}`);
  return reply;
}

export const cancelNative = (job: string) => call(`cancel?id=${job}`, '').then(() => {}, () => {});

/** Lets the exporter read a media file, without copying it where possible. */
async function shareFile(file: File): Promise<string> {
  const pieces: Blob[] = [];
  for (let i = 0; i < PIECES; i++) {
    const at = Math.floor((Math.max(0, file.size - PIECE) * i) / (PIECES - 1));
    pieces.push(file.slice(at, at + PIECE));
  }
  const found = await call(`media?size=${file.size}`, new Blob(pieces));
  if (found.ok) return found.text();
  const media = await (await call('media/new', '')).text();
  for (let at = 0; at < file.size; at += UPLOAD) await call(`media/add?media=${media}`, file.slice(at, at + UPLOAD));
  return media;
}

type Video = Omit<OpenStream, 'id' | 'from'> & { rotation: number; timeOf(t: Us): Promise<Us | undefined> };

async function openVideo(pool: MediaPool, assetId: string): Promise<Video> {
  const track = await pool.videoTrack(assetId);
  if (!track) throw new Error('No video track');
  const samples = (await pool.videoSink(assetId)).samples();
  const sample = (await samples.next()).value;
  if (!sample) throw new Error('The video has no pictures');
  try {
    const { matrix, fullRange, transfer, primaries } = sample.colorSpace;
    const ok = (value: string | null, allowed: string[]) => value === null || allowed.includes(value);
    if (
      !ok(matrix, ['bt709']) ||
      !ok(transfer, ['bt709', 'smpte170m', 'iec61966-2-1']) ||
      !ok(primaries, ['bt709']) ||
      sample.squarePixelWidth !== sample.visibleRect.width ||
      sample.squarePixelHeight !== sample.visibleRect.height ||
      sample.flip
    ) {
      throw new Error(`Its colors or shape are not supported (${matrix}, ${transfer}, ${primaries})`);
    }
    const packets = new EncodedPacketSink(track);
    return {
      media: await shareFile(pool.file(assetId)!),
      mime: (await pool.input(assetId).getMimeType()).split(';')[0],
      first: sample.microsecondTimestamp,
      width: sample.visibleRect.width,
      height: sample.visibleRect.height,
      matrix: 'bt709',
      fullRange: fullRange ?? false,
      rotation: sample.rotation,
      timeOf: async (t) => {
        const packet = await packets.getPacket((t + 1000) / 1e6, { metadataOnly: true });
        return packet ? packet.microsecondTimestamp : undefined;
      },
    };
  } finally {
    sample.close();
    await samples.return(undefined);
  }
}

export interface NativeOptions {
  total: number;
  requestAudio(startFrame: number, frames: number): Promise<Float32Array<ArrayBuffer>>;
  /** Called with a number for the export, which can be used to cancel it. */
  onStart(job: string): void;
  onFrame(done: number): void;
}

/** Renders in the desktop app's Rust engine, straight to the Downloads folder. */
export async function renderNative(req: ExportRequest, pool: MediaPool, o: NativeOptions): Promise<Saved> {
  const { project, range, width, height, audioFrames, quality } = req;
  const { fps, sampleRate } = project.settings;
  const videos = new Map<string, Promise<Video>>();
  const videoOf = (assetId: string) => {
    let video = videos.get(assetId);
    if (!video) videos.set(assetId, (video = openVideo(pool, assetId)));
    return video;
  };

  const spec = {
    name: req.filename,
    width,
    height,
    fps,
    codec: req.format,
    quantizer: QUANTIZER[quality],
    sampleRate: audioFrames ? sampleRate : 0,
    audioBitrate: AUDIO_BITRATE[quality],
  };
  const job = await (await call('start', JSON.stringify(spec))).text();
  o.onStart(job);
  try {
    let uploads: Promise<unknown>[] = [];
    const recorder = new Recorder(width, height, (id, kind, w, h, data) =>
      uploads.push(call(`texture?id=${job}&texture=${id}&kind=${kind}&width=${w}&height=${h}`, data)),
    );
    const compositor = new Compositor(recorder);
    const streams = new Map<string, number>();

    const record = async (i: number): Promise<FrameSteps> => {
      const layers = layersAt(project, range.start + frameTime(i, fps));
      const open: OpenStream[] = [];
      const items = await Promise.all(
        layers.map(async (layer): Promise<DrawItem> => {
          const { asset, clip, sourceTime } = layer;
          if (!asset) return { layer };
          if (asset.kind === 'image') return { layer, frame: await imageFrame(pool, asset.id) };
          const { rotation, timeOf, ...video } = await videoOf(asset.id);
          let id = streams.get(clip.id);
          if (id === undefined) {
            streams.set(clip.id, (id = recorder.newId()));
            open.push({ id, from: Math.round(sourceTime), ...video });
          }
          const sideways = rotation % 180 !== 0;
          const frame: Frame = {
            key: `${id}@${sourceTime}`,
            width: sideways ? video.height : video.width,
            height: sideways ? video.width : video.height,
            rotation,
            stream: id,
            time: sourceTime,
          };
          // A mask follows the picture that is shown, which can be a little older.
          const maskTime = clip.mask ? await timeOf(sourceTime) : undefined;
          return { layer, frame, maskTime };
        }),
      );
      const used = new Set(layers.map((l) => l.clip.id));
      const close: number[] = [];
      for (const [clip, id] of streams) {
        if (used.has(clip)) continue;
        close.push(id);
        streams.delete(clip);
      }
      compositor.draw(items);
      return { ...recorder.take(), open, close };
    };

    const sendVideo = async () => {
      for (let i = 0; i < o.total; ) {
        const frames: FrameSteps[] = [];
        for (; i < o.total && frames.length < BATCH; i++) frames.push(await record(i));
        await Promise.all(uploads);
        uploads = [];
        // Answers once the exporter has room for more.
        o.onFrame(+(await (await call(`frames?id=${job}`, JSON.stringify(frames))).text()));
      }
    };
    const sendAudio = async () => {
      const chunk = AUDIO_CHUNK_SECONDS * sampleRate;
      for (let start = 0; start < audioFrames; start += chunk) {
        const data = await o.requestAudio(start, Math.min(chunk, audioFrames - start));
        await call(`audio?id=${job}&start=${start}`, data);
      }
    };
    await Promise.all([sendVideo(), sendAudio()]);
    await call(`finish?id=${job}`, '');
    for (;;) {
      const state: { frame: number; saved?: Saved } = await (await call(`state?id=${job}`)).json();
      o.onFrame(state.frame);
      if (state.saved) return state.saved;
      await new Promise((r) => setTimeout(r, 40));
    }
  } catch (e) {
    await cancelNative(job);
    throw e;
  }
}
