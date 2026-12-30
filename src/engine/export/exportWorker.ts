import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { frameTime } from '../../model/ops';
import { CanvasCompositor, type DrawItem } from '../compositor';
import { useFont } from '../fonts';
import { FrameStream, imageFrame } from '../frames';
import { masks } from '../masks';
import { MediaPool } from '../mediaPool';
import { layersAt } from '../renderGraph';
import { canRenderNatively, renderNative } from './native';
import type { ExportRequest, FromWorker, ToWorker } from './protocol';
import { copiedFrames, planSegments, writeSmart, type Segment } from './smart';

const post = (message: FromWorker, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

const audioReplies = new Map<number, (data: Float32Array<ArrayBuffer>) => void>();

function requestAudio(startFrame: number, frames: number) {
  return new Promise<Float32Array<ArrayBuffer>>((resolve) => {
    audioReplies.set(startFrame, resolve);
    post({ type: 'need-audio', startFrame, frames });
  });
}

const AUDIO_CHUNK_SECONDS = 5;
const QUALITY = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH };
/** Bits per pixel per frame for re-encoded parts of a smart export. */
const DENSITY = { low: 0.07, medium: 0.12, high: 0.2 };

type Acceleration = 'prefer-hardware' | 'prefer-software';

async function render(
  req: ExportRequest,
  pool: MediaPool,
  hardwareAcceleration: Acceleration,
  segments: Segment[] | null,
) {
  const { project, width, height, audioFrames, range, format } = req;
  const { fps, sampleRate } = project.settings;
  const quality = QUALITY[req.quality];
  const total = frameCount(req);
  const copied = segments ? copiedFrames(segments) : 0;

  const canvas = new OffscreenCanvas(width, height);
  const compositor = new CanvasCompositor(canvas);
  const target = new BufferTarget();
  const output = new Output({
    format: format === 'vp9' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });

  let audio: AudioSampleSource | null = null;
  if (audioFrames) {
    const options = { numberOfChannels: 2, sampleRate, quality };
    // Some browsers have no AAC encoder; Opus is also valid in MP4.
    const aac = format !== 'vp9' && (await canEncodeAudio('aac', options));
    audio = new AudioSampleSource({ codec: aac ? 'aac' : 'opus', quality });
  }

  const streams = new Map<string, FrameStream>();
  const closeStreams = (keep?: Set<string>) => {
    for (const [id, stream] of streams) {
      if (keep?.has(id)) continue;
      stream.close();
      streams.delete(id);
    }
  };

  const draw = async (i: number) => {
    const layers = layersAt(project, range.start + frameTime(i, fps));
    const items = await Promise.all(
      layers.map(async (layer): Promise<DrawItem> => {
        const { asset, clip, sourceTime } = layer;
        if (!asset) return { layer };
        if (asset.kind === 'image') return { layer, frame: await imageFrame(pool, asset.id) };
        let stream = streams.get(clip.id);
        if (!stream) {
          stream = new FrameStream(pool, asset.id, sourceTime);
          streams.set(clip.id, stream);
        }
        const frame = await stream.frameAt(sourceTime);
        if (stream.error) throw stream.error;
        return { layer, frame };
      }),
    );
    closeStreams(new Set(layers.map((l) => l.clip.id)));
    compositor.draw(items);
  };

  let lastPost = 0;
  const onFrame = (frame: number) => {
    const now = performance.now();
    if (now - lastPost < 100 && frame !== total) return;
    lastPost = now;
    post({ type: 'progress', frame, total, copied });
  };

  let writeVideo: () => Promise<void>;
  if (segments) {
    const source = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(source, { frameRate: fps });
    writeVideo = async () => {
      await writeSmart({
        segments,
        output: source,
        canvas,
        fps,
        bitrate: Math.round(width * height * fps * DENSITY[req.quality]),
        hardwareAcceleration,
        draw,
        skip: () => closeStreams(),
        onFrame,
      });
      source.close();
    };
  } else {
    const source = new CanvasSource(canvas, {
      codec: format,
      quality,
      keyFrameInterval: 2,
      hardwareAcceleration,
    });
    output.addVideoTrack(source, { frameRate: fps });
    writeVideo = async () => {
      for (let i = 0; i < total; i++) {
        await draw(i);
        // Resolves when the encoder has room, which keeps memory use flat.
        await source.add(i / fps, 1 / fps);
        onFrame(i + 1);
      }
      source.close();
    };
  }
  if (audio) output.addAudioTrack(audio);

  const writeAudio = async () => {
    if (!audio) return;
    const chunk = AUDIO_CHUNK_SECONDS * sampleRate;
    for (let start = 0; start < audioFrames; start += chunk) {
      const frames = Math.min(chunk, audioFrames - start);
      const sample = new AudioSample({
        data: await requestAudio(start, frames),
        format: 'f32-planar',
        numberOfChannels: 2,
        sampleRate,
        timestamp: start / sampleRate,
      });
      try {
        await audio.add(sample);
      } finally {
        sample.close();
      }
    }
    audio.close();
  };

  await output.start();
  try {
    await Promise.all([writeVideo(), writeAudio()]);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    closeStreams();
  }
  return { buffer: target.buffer!, mimeType: format === 'vp9' ? 'video/webm' : 'video/mp4' };
}

const frameCount = ({ range, project }: ExportRequest) =>
  Math.max(1, Math.ceil(((range.end - range.start) * project.settings.fps) / 1e6 - 0.01));

async function start(req: ExportRequest) {
  const { width, height, format, project, range } = req;
  const { fps } = project.settings;
  const pool = new MediaPool();
  for (const [id, file] of req.files) pool.add(id, file);
  for (const [id, track] of req.masks) masks.set(id, track);
  await Promise.all(req.fonts.map(useFont));

  const hardware = await canEncodeVideo(format, {
    width,
    height,
    quality: QUALITY[req.quality],
    hardwareAcceleration: 'prefer-hardware',
  });
  const native = req.native && (await canRenderNatively(format));
  const attempts: [Acceleration, Segment[] | null][] = [];
  if (req.smart && format === 'avc') {
    const total = frameCount(req);
    const segments = await planSegments(
      pool,
      project,
      total,
      (i) => range.start + frameTime(i, fps),
      width,
      height,
    ).catch((e) => {
      console.warn('Could not plan a smart export', e);
      return [];
    });
    // Below this, the extra key frames cost more than copying saves, or the Rust exporter is faster.
    if (copiedFrames(segments) > total * (native ? 0.6 : 0.1)) {
      attempts.push([hardware ? 'prefer-hardware' : 'prefer-software', segments]);
    }
  }
  if (native && !attempts.length) {
    const total = frameCount(req);
    try {
      const saved = await renderNative(req, pool, {
        total,
        requestAudio,
        onStart: (job) => post({ type: 'native', job }),
        onFrame: (frame) => post({ type: 'progress', frame, total, copied: 0 }),
      });
      post({ type: 'saved', ...saved });
      return;
    } catch (e) {
      console.warn('The Rust exporter could not do this one, using the built-in one', e);
    }
  }
  if (hardware) attempts.push(['prefer-hardware', null]);
  // Hardware encoders can claim support and then fail, so software is the last resort.
  attempts.push(['prefer-software', null]);

  for (const [i, [acceleration, segments]] of attempts.entries()) {
    try {
      const result = await render(req, pool, acceleration, segments);
      post({ type: 'done', ...result }, [result.buffer]);
      return;
    } catch (e) {
      if (i === attempts.length - 1) throw e;
      console.warn('Export attempt failed, trying another way', e);
    }
  }
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'audio') {
    audioReplies.get(data.startFrame)?.(data.data);
    audioReplies.delete(data.startFrame);
    return;
  }
  start(data).catch((e) =>
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) }),
  );
};
