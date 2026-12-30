import { useEffect, useRef, useState } from 'react';
import { LANGUAGES, findLanguage } from '../ai/languages';
import { transcribe } from '../ai/transcribe';
import { audioSegments } from '../engine/audio';
import { player } from '../engine/player';
import { hasCaptions, setCaptions } from '../model/captions';
import { projectDuration } from '../model/ops';
import { editor, useEditor } from '../state/store';
import { timecode } from './format';

type Status =
  | { step: 'ready' }
  | { step: 'running'; label: string; value: number }
  | { step: 'done'; count: number; language: string }
  | { step: 'failed'; message: string };

const STAGES = {
  audio: 'Reading the sound',
  download: 'Downloading the speech model (only needed once)',
  transcribe: 'Transcribing',
};
const REMEMBER = 'elitecut-speech-language';

export function TranscribeDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const [language, setLanguage] = useState(() => localStorage.getItem(REMEMBER) ?? '');
  const [status, setStatus] = useState<Status>({ step: 'ready' });
  const { fps } = project.settings;
  const start = project.markIn ?? 0;
  const end = Math.min(project.markOut ?? Infinity, projectDuration(project));
  const marked = project.markIn !== undefined || project.markOut !== undefined;
  const heard = audioSegments(project).filter((s) => s.start < end && s.end > start);
  const blocked = !heard.length
    ? 'There is no sound to transcribe. Check for muted tracks.'
    : heard.some((s) => missing.includes(s.assetId)) && 'Some clips use missing files. Import those files again first.';

  useEffect(() => {
    player.pause();
    dialog.current!.showModal();
    return () => abort.current?.abort();
  }, []);

  const run = async () => {
    const controller = (abort.current = new AbortController());
    setStatus({ step: 'running', label: STAGES.audio, value: 0 });
    try {
      const result = await transcribe(player.pool, project, {
        language: language || null,
        start,
        end,
        signal: controller.signal,
        onProgress: (stage, value) => setStatus({ step: 'running', label: STAGES[stage], value }),
      });
      if (result.captions.length) editor().commit((p) => setCaptions(p, result.captions));
      setStatus({ step: 'done', count: result.captions.length, language: findLanguage(result.language)?.name ?? result.language });
    } catch (e) {
      if (controller.signal.aborted) setStatus({ step: 'ready' });
      else {
        console.error('Transcribing failed', e);
        setStatus({ step: 'failed', message: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  const running = status.step === 'running';
  const idle = status.step === 'ready' || status.step === 'failed';
  return (
    <dialog
      ref={dialog}
      aria-labelledby="transcribe-title"
      onCancel={(e) => running && e.preventDefault()}
      onClose={() => editor().set({ dialog: null })}
      className="m-auto w-[min(400px,92vw)] rounded-[3px] border border-black bg-panel text-ink select-text backdrop:bg-black/60"
    >
      <h2 id="transcribe-title" className="panel-title">Transcribe</h2>
      <div className="p-3">
        {idle && (
          <>
            <dl className="grid grid-cols-[90px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
              <dt className="text-right"><label htmlFor="speech-language">Language</label></dt>
              <dd>
                <select
                  id="speech-language"
                  className="field w-full"
                  value={language}
                  onChange={(e) => {
                    setLanguage(e.target.value);
                    localStorage.setItem(REMEMBER, e.target.value);
                  }}
                >
                  <option value="">Detect</option>
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.name}</option>
                  ))}
                </select>
              </dd>
              <dt className="text-right">{marked ? 'In to out' : 'Timeline'}</dt>
              <dd className="text-bright tabular-nums">{timecode(Math.max(0, end - start), fps)}</dd>
            </dl>
            <p className="mt-3 text-dim">
              Runs on this computer. The first use of a language downloads a model of about 35 MB. Mute music tracks for better results.
            </p>
            {!!hasCaptions(project) && <p className="mt-2">This replaces everything on the Captions track.</p>}
            {blocked && <p className="mt-2 text-alert">{blocked}</p>}
            {status.step === 'failed' && <p className="mt-2 text-alert">Could not transcribe: {status.message}.</p>}
          </>
        )}
        {running && (
          <>
            <progress className="mb-2 block h-1.5 w-full accent-mark" value={status.value} max={1} aria-label="Progress" />
            <p className="flex justify-between text-dim tabular-nums">
              <span>{status.label}</span>
              <span>{Math.floor(status.value * 100)}%</span>
            </p>
          </>
        )}
        {status.step === 'done' && (
          <p role="status">
            {status.count
              ? `Added ${status.count} ${status.count === 1 ? 'caption' : 'captions'} in ${status.language}, on the Captions track.`
              : `No speech was found in ${status.language}.`}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line bg-base p-2 [&>.btn]:rounded-[3px]">
        {running ? (
          <button className="btn" onClick={() => abort.current!.abort()}>Cancel</button>
        ) : (
          <button className="btn" onClick={() => dialog.current!.close()}>Close</button>
        )}
        {idle && <button className="btn btn-primary" disabled={!!blocked} onClick={run}>Transcribe</button>}
      </div>
    </dialog>
  );
}
