import { projectDuration } from '../../model/ops';
import type { Project, Us } from '../../model/types';
import { audioSegments, mixAudio } from '../audio';
import { fontCss } from '../fonts';
import { ownFonts } from '../../state/fonts';
import { masks } from '../masks';
import { cancelNative } from './native';
import type { MediaPool } from '../mediaPool';
import type { ExportQuality, FromWorker, ToWorker, VideoFormat } from './protocol';

export interface ExportOptions {
  /** Length of the shorter side: 720, 1080 or 2160. */
  resolution: number;
  range?: { start: Us; end: Us };
  format?: VideoFormat;
  quality?: ExportQuality;
  audio?: boolean;
  smart?: boolean;
  native?: boolean;
  filename: string;
  signal: AbortSignal;
  onProgress(frame: number, total: number, copied: number): void;
}

/** Output size for a preset, keeping the project's shape. H.264 needs even sizes. */
export function exportSize(p: Project, resolution: number) {
  const { width, height } = p.settings;
  const scale = resolution / Math.min(width, height);
  const even = (n: number) => Math.round((n * scale) / 2) * 2;
  return { width: even(width), height: even(height) };
}

/** An export that is in the Downloads folder. */
export interface Exported {
  name: string;
  size: number;
  /** For downloading it again. Not there when the desktop app wrote the file itself. */
  url?: string;
}

function download(blob: Blob, name: string): Exported {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  return { name, size: blob.size, url };
}

/** Renders the timeline in a worker and saves it. Rejects with AbortError if cancelled. */
export function exportProject(pool: MediaPool, project: Project, options: ExportOptions) {
  const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' });
  const send = (message: ToWorker, transfer: Transferable[] = []) =>
    worker.postMessage(message, transfer);

  const range = options.range ?? { start: 0, end: projectDuration(project) };
  const { sampleRate } = project.settings;
  const firstSample = Math.round((range.start / 1e6) * sampleRate);

  let nativeJob: string | null = null;

  return new Promise<Exported>((resolve, reject) => {
    const abort = () => {
      if (nativeJob) void cancelNative(nativeJob);
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    if (options.signal.aborted) return abort();
    options.signal.addEventListener('abort', abort);
    worker.onerror = (e) => reject(new Error(e.message || 'The export worker crashed'));
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      switch (data.type) {
        case 'need-audio':
          // Web Audio does not exist in workers, so audio is mixed here in chunks.
          mixAudio(pool, project, firstSample + data.startFrame, data.frames).then(
            (mix) =>
              send({ type: 'audio', startFrame: data.startFrame, data: mix }, [mix.buffer]),
            reject,
          );
          break;
        case 'progress':
          options.onProgress(data.frame, data.total, data.copied);
          break;
        case 'done':
          resolve(download(new Blob([data.buffer], { type: data.mimeType }), options.filename));
          break;
        case 'native':
          nativeJob = data.job;
          break;
        case 'saved':
          resolve({ size: data.size, name: data.name });
          break;
        case 'error':
          reject(new Error(data.message));
          break;
      }
    };

    const used = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.assetId)));
    const files = project.assets.flatMap((a): [string, File][] => {
      const file = pool.file(a.id);
      return used.has(a.id) && file ? [[a.id, file]] : [];
    });
    const audioFrames =
      options.audio !== false && audioSegments(project).length
        ? Math.ceil(((range.end - range.start) / 1e6) * sampleRate)
        : 0;
    const texts = project.tracks.flatMap((t) => t.clips.flatMap((c) => c.text ?? []));
    const families = new Set(texts.flatMap((t) => [t.font, ...(t.spans ?? []).map((s) => s.font)]));
    send({
      type: 'start',
      project,
      files,
      masks: [...masks].filter(([id]) => project.tracks.some((t) => t.clips.some((c) => c.mask?.id === id))),
      fonts: ownFonts.getState().fonts.filter((f) => families.has(fontCss(f.family))),
      ...exportSize(project, options.resolution),
      audioFrames,
      range,
      format: options.format ?? 'avc',
      quality: options.quality ?? 'high',
      smart: options.smart ?? true,
      native: options.native ?? true,
      filename: options.filename,
    });
  }).finally(() => worker.terminate());
}
