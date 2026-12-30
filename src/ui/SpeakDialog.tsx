import { useEffect, useRef, useState } from 'react';
import { VOICES, createVoice, wavFile } from '../ai/speak';
import { player } from '../engine/player';
import { insertBeside } from '../model/ops';
import { importFiles } from '../state/media';
import { editor } from '../state/store';

type Status = { step: 'ready' } | { step: 'running'; label: string; value: number } | { step: 'failed'; message: string };

const STAGES = { download: 'Downloading the voice model (only needed once)', speak: 'Speaking' };
const REMEMBER = 'elitecut-voice';

/** The text of the selected titles, in timeline order. */
const selectedText = () => {
  const { project, selection } = editor();
  return project.tracks
    .flatMap((t) => t.clips.filter((c) => c.text && selection.includes(c.id)))
    .sort((a, b) => a.start - b.start)
    .map((c) => c.text!.content.replace(/\s*\n\s*/g, ' '))
    .join('\n');
};

export function SpeakDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const engine = useRef<ReturnType<typeof createVoice> | null>(null);
  const [text, setText] = useState(selectedText);
  const [voice, setVoice] = useState(() => {
    const last = localStorage.getItem(REMEMBER);
    return VOICES.some((v) => v.id === last) ? last! : VOICES[0].id;
  });
  const [speed, setSpeed] = useState(1);
  const [status, setStatus] = useState<Status>({ step: 'ready' });
  const [made, setMade] = useState<{ key: string; file: File; url: string } | null>(null);
  const key = JSON.stringify([text.trim(), voice, speed]);
  const fresh = made?.key === key ? made : null;

  useEffect(() => {
    player.pause();
    dialog.current!.showModal();
    return () => engine.current?.close();
  }, []);
  useEffect(() => () => {
    if (made) URL.revokeObjectURL(made.url);
  }, [made]);

  /** The spoken text, or null if it was cancelled or failed. */
  const make = async (): Promise<File | null> => {
    if (fresh) return fresh.file;
    engine.current ??= createVoice();
    setStatus({ step: 'running', label: 'Starting', value: 0 });
    try {
      const audio = await engine.current.speak({ text, voice, speed }, (stage, value) =>
        setStatus({ step: 'running', label: STAGES[stage], value }));
      const { name } = VOICES.find((v) => v.id === voice)!;
      const words = text.replace(/[^\p{L}\p{N}' ]+/gu, ' ').trim().split(/\s+/).slice(0, 5).join(' ');
      const file = wavFile(audio, `${name} - ${words}.wav`);
      setMade({ key, file, url: URL.createObjectURL(file) });
      setStatus({ step: 'ready' });
      return file;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setStatus({ step: 'ready' });
      else {
        console.error('Speaking failed', e);
        setStatus({ step: 'failed', message: e instanceof Error ? e.message : String(e) });
      }
      return null;
    }
  };

  const add = async () => {
    const file = await make();
    const [asset] = file ? await importFiles([file]) : [];
    if (!asset) return;
    let clipId = '';
    editor().commit((p) => {
      const added = insertBeside(p, asset, editor().playhead);
      clipId = added.clipId;
      return added.project;
    });
    editor().select([clipId]);
    dialog.current?.close();
  };

  const running = status.step === 'running';
  return (
    <dialog
      ref={dialog}
      aria-labelledby="speak-title"
      onCancel={(e) => running && e.preventDefault()}
      onClose={() => editor().set({ dialog: null })}
      className="m-auto w-[min(460px,92vw)] rounded-[3px] border border-black bg-panel text-ink select-text backdrop:bg-black/60"
    >
      <h2 id="speak-title" className="panel-title">Text to Speech</h2>
      <div className="p-3">
        <textarea
          aria-label="Text to speak"
          className="field block h-32 w-full resize-y py-1.5 leading-normal"
          placeholder="Type what the voice should say, in English"
          value={text}
          disabled={running}
          onChange={(e) => setText(e.target.value)}
        />
        <dl className="mt-3 grid grid-cols-[50px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
          <dt className="text-right"><label htmlFor="speak-voice">Voice</label></dt>
          <dd>
            <select
              id="speak-voice"
              className="field w-full"
              value={voice}
              disabled={running}
              onChange={(e) => {
                setVoice(e.target.value);
                localStorage.setItem(REMEMBER, e.target.value);
              }}
            >
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>{v.name} ({v.about})</option>
              ))}
            </select>
          </dd>
          <dt className="text-right"><label htmlFor="speak-speed">Speed</label></dt>
          <dd className="flex items-center gap-2">
            <input
              id="speak-speed"
              type="range"
              className="min-w-0 flex-1"
              min={0.7}
              max={1.5}
              step={0.05}
              value={speed}
              disabled={running}
              onChange={(e) => setSpeed(+e.target.value)}
            />
            <span className="w-10 text-right text-bright tabular-nums">{speed.toFixed(2)}×</span>
          </dd>
        </dl>
        {running ? (
          <div className="mt-3">
            <progress className="mb-2 block h-1.5 w-full accent-mark" value={status.value} max={1} aria-label="Progress" />
            <p className="flex justify-between text-dim tabular-nums">
              <span>{status.label}</span>
              <span>{Math.floor(status.value * 100)}%</span>
            </p>
          </div>
        ) : fresh ? (
          <audio className="mt-3 block h-8 w-full" src={fresh.url} controls autoPlay />
        ) : (
          <p className="mt-3 text-dim">Runs on this computer. The first use downloads a model of about 35 MB.</p>
        )}
        {status.step === 'failed' && <p className="mt-2 text-alert">Could not speak: {status.message}.</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line bg-base p-2 [&>.btn]:rounded-[3px]">
        {running ? (
          <button className="btn" onClick={() => engine.current!.close()}>Cancel</button>
        ) : (
          <>
            <button className="btn" onClick={() => dialog.current!.close()}>Close</button>
            <button className="btn" disabled={!text.trim() || !!fresh} onClick={make}>Listen</button>
            <button className="btn btn-primary" disabled={!text.trim()} onClick={add}>Add at Playhead</button>
          </>
        )}
      </div>
    </dialog>
  );
}
