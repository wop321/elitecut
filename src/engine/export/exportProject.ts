import { projectDuration } from '../../model/ops';
import type { Project } from '../../model/types';
import { audioSegments, mixAudio } from '../audio';
import type { MediaPool } from '../mediaPool';
import type { FromWorker, ToWorker } from './protocol';

export interface ExportOptions {
  /** Length of the shorter side: 720, 1080 or 2160. */
  resolution: number;
  signal: AbortSignal;
  onProgress(frame: number, total: number): void;
}

/** Output size for a preset, keeping the project's shape. H.264 needs even sizes. */
export function exportSize(p: Project, resolution: number) {
  const { width, height } = p.settings;
  const scale = resolution / Math.min(width, height);
  const even = (n: number) => Math.round((n * scale) / 2) * 2;
  return { width: even(width), height: even(height) };
}

/** Renders the timeline to an MP4 in a worker. Rejects with AbortError if cancelled. */
export function exportProject(pool: MediaPool, project: Project, options: ExportOptions) {
  const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' });
  const send = (message: ToWorker, transfer: Transferable[] = []) =>
    worker.postMessage(message, transfer);

  return new Promise<Blob>((resolve, reject) => {
    const abort = () => reject(new DOMException('Export cancelled', 'AbortError'));
    if (options.signal.aborted) return abort();
    options.signal.addEventListener('abort', abort);
    worker.onerror = (e) => reject(new Error(e.message || 'The export worker crashed'));
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      switch (data.type) {
        case 'need-audio':
          // Web Audio does not exist in workers, so audio is mixed here in chunks.
          mixAudio(pool, project, data.startFrame, data.frames).then(
            (mix) =>
              send({ type: 'audio', startFrame: data.startFrame, data: mix }, [mix.buffer]),
            reject,
          );
          break;
        case 'progress':
          options.onProgress(data.frame, data.total);
          break;
        case 'done':
          resolve(new Blob([data.buffer], { type: data.mimeType }));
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
    const audioFrames = audioSegments(project).length
      ? Math.ceil((projectDuration(project) / 1e6) * project.settings.sampleRate)
      : 0;
    send({ type: 'start', project, files, ...exportSize(project, options.resolution), audioFrames });
  }).finally(() => worker.terminate());
}
