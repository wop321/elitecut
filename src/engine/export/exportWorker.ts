import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { frameTime, projectDuration } from '../../model/ops';
import { Compositor, type DrawItem } from '../compositor';
import { FrameStream, imageFrame } from '../frames';
import { MediaPool } from '../mediaPool';
import { layersAt } from '../renderGraph';
import type { ExportRequest, FromWorker, ToWorker } from './protocol';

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

type Acceleration = 'prefer-hardware' | 'prefer-software';

async function render(req: ExportRequest, hardwareAcceleration: Acceleration) {
  const { project, width, height, audioFrames } = req;
  const { fps, sampleRate } = project.settings;
  const pool = new MediaPool();
  for (const [id, file] of req.files) pool.add(id, file);

  const canvas = new OffscreenCanvas(width, height);
  const compositor = new Compositor(canvas);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new CanvasSource(canvas, {
    codec: 'avc',
    quality: QUALITY_HIGH,
    keyFrameInterval: 2,
    hardwareAcceleration,
  });
  output.addVideoTrack(video, { frameRate: fps });

  let audio: AudioSampleSource | null = null;
  if (audioFrames) {
    const options = { numberOfChannels: 2, sampleRate, quality: QUALITY_HIGH };
    // Some browsers have no AAC encoder; Opus is also valid in MP4.
    const codec = (await canEncodeAudio('aac', options)) ? 'aac' : 'opus';
    audio = new AudioSampleSource({ codec, quality: QUALITY_HIGH });
    output.addAudioTrack(audio);
  }
  await output.start();

  const streams = new Map<string, FrameStream>();

  const renderVideo = async () => {
    const total = Math.max(1, Math.ceil((projectDuration(project) * fps) / 1e6 - 0.01));
    let lastPost = 0;
    for (let i = 0; i < total; i++) {
      const layers = layersAt(project, frameTime(i, fps));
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
      const active = new Set(layers.map((l) => l.clip.id));
      for (const [id, stream] of streams) {
        if (!active.has(id)) {
          stream.close();
          streams.delete(id);
        }
      }
      compositor.draw(items);
      // Resolves when the encoder has room, which keeps memory use flat.
      await video.add(i / fps, 1 / fps);
      const now = performance.now();
      if (now - lastPost > 100 || i === total - 1) {
        lastPost = now;
        post({ type: 'progress', frame: i + 1, total });
      }
    }
    video.close();
  };

  const renderAudio = async () => {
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
      await audio.add(sample);
      sample.close();
    }
    audio.close();
  };

  try {
    await Promise.all([renderVideo(), renderAudio()]);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const s of streams.values()) s.close();
  }
  return { buffer: target.buffer!, mimeType: 'video/mp4' };
}

async function start(req: ExportRequest) {
  const size = { width: req.width, height: req.height, quality: QUALITY_HIGH };
  const hardware = await canEncodeVideo('avc', { ...size, hardwareAcceleration: 'prefer-hardware' });
  let result;
  try {
    result = await render(req, hardware ? 'prefer-hardware' : 'prefer-software');
  } catch (e) {
    // Hardware encoders can claim support and then fail, so try once in software.
    if (!hardware) throw e;
    console.warn('Hardware export failed, retrying in software', e);
    result = await render(req, 'prefer-software');
  }
  post({ type: 'done', ...result }, [result.buffer]);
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
