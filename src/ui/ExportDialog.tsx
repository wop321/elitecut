import { useEffect, useRef, useState } from 'react';
import { exportProject, exportSize } from '../engine/export/exportProject';
import { player } from '../engine/player';
import { editor, useEditor } from '../state/store';
import { clock } from './format';

type Status =
  | { step: 'ready' }
  | { step: 'running'; frame: number; total: number; elapsed: number }
  | { step: 'done'; url: string; size: number; frames: number; elapsed: number }
  | { step: 'failed'; message: string };

const PRESETS = [
  [720, '720p'],
  [1080, '1080p'],
  [2160, '4K'],
] as const;

export function ExportDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [resolution, setResolution] = useState<number>(1080);
  const [status, setStatus] = useState<Status>({ step: 'ready' });
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const { fps } = project.settings;
  const filename = `${(project.name ?? 'New Project').replace(/[\\/:*?"<>|]/g, '-')}.mp4`;
  const blocked = project.tracks.some((t) => t.clips.some((c) => c.assetId && missing.includes(c.assetId)));

  useEffect(() => {
    player.pause();
    dialog.current!.showModal();
    return () => abort.current?.abort();
  }, []);

  const url = status.step === 'done' ? status.url : null;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const start = async () => {
    const controller = (abort.current = new AbortController());
    const began = performance.now();
    const elapsed = () => (performance.now() - began) / 1000;
    let frames = 0;
    setStatus({ step: 'running', frame: 0, total: 1, elapsed: 0 });
    try {
      const blob = await exportProject(player.pool, project, {
        resolution,
        signal: controller.signal,
        onProgress: (frame, total) => {
          frames = total;
          setStatus({ step: 'running', frame, total, elapsed: elapsed() });
        },
      });
      const took = elapsed();
      const href = URL.createObjectURL(blob);
      setStatus({ step: 'done', url: href, size: blob.size, frames, elapsed: took });
      Object.assign(document.createElement('a'), { href, download: filename }).click();
    } catch (e) {
      if (controller.signal.aborted) setStatus({ step: 'ready' });
      else {
        console.error('Export failed', e);
        setStatus({ step: 'failed', message: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  const close = () => editor().set({ dialog: null });
  const running = status.step === 'running';
  const size = exportSize(project, resolution);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="export-title"
      onCancel={(e) => running && e.preventDefault()}
      onClose={close}
      className="m-auto w-[min(400px,92vw)] rounded-md border border-black bg-panel p-5 text-ink select-text backdrop:bg-black/60"
    >
      <h2 id="export-title" className="mb-4 text-[15px] font-semibold text-bright">Export MP4</h2>

      {(status.step === 'ready' || status.step === 'failed') && (
        <>
          <fieldset className="mb-2 flex gap-4">
            <legend className="mb-1.5 text-dim">Resolution</legend>
            {PRESETS.map(([value, name]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" name="resolution" checked={resolution === value} onChange={() => setResolution(value)} />
                {name}
              </label>
            ))}
          </fieldset>
          <p className="text-dim tabular-nums">{size.width}×{size.height}, {fps} fps</p>
          {blocked && <p className="mt-3 text-alert">Some clips use missing files. Import those files again first.</p>}
          {status.step === 'failed' && <p className="mt-3 text-alert">Export failed: {status.message}</p>}
        </>
      )}

      {running && (
        <>
          <progress className="mb-2 h-2 w-full" value={status.frame} max={status.total} aria-label="Export progress" />
          <p className="flex justify-between text-dim tabular-nums">
            <span>{Math.floor((status.frame / status.total) * 100)}%</span>
            <span>
              {status.frame > 0 &&
                `${clock((status.elapsed / status.frame) * (status.total - status.frame))} left`}
            </span>
          </p>
        </>
      )}

      {status.step === 'done' && (
        <p role="status">
          Saved to your downloads ({(status.size / 1e6).toFixed(1)} MB).
          <span className="mt-1 block text-dim tabular-nums">
            {status.frames} frames in {status.elapsed.toFixed(1)} s, {Math.round(status.frames / status.elapsed)} fps,{' '}
            {(status.frames / fps / status.elapsed).toFixed(1)}× real time
          </span>
        </p>
      )}

      <div className="mt-5 flex justify-end gap-2">
        {running ? (
          <button className="btn" onClick={() => abort.current!.abort()}>Cancel export</button>
        ) : (
          <button className="btn" onClick={() => dialog.current!.close()}>Close</button>
        )}
        {status.step === 'done' && (
          <a className="btn" href={status.url} download={filename}>Download again</a>
        )}
        {(status.step === 'ready' || status.step === 'failed') && (
          <button className="btn btn-primary" disabled={blocked} onClick={start}>Export</button>
        )}
      </div>
    </dialog>
  );
}
