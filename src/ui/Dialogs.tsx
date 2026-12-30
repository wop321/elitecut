import { useEffect, useRef, type ReactNode } from 'react';
import { editor, useEditor } from '../state/store';
import { ExportDialog } from './ExportDialog';
import { ShapeSelect } from './Preview';
import { SpeakDialog } from './SpeakDialog';
import { TranscribeDialog } from './TranscribeDialog';

function Dialog({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onClose={() => editor().set({ dialog: null })}
      className={`m-auto rounded-[3px] border border-black bg-panel text-ink backdrop:bg-black/60 ${wide ? 'w-[min(720px,94vw)]' : 'w-[min(380px,92vw)]'}`}
    >
      <h2 id="dialog-title" className="panel-title">{title}</h2>
      <div className="p-3">{children}</div>
      <div className="flex justify-end border-t border-line bg-base p-2">
        <button className="btn rounded-[3px]" onClick={() => ref.current!.close()}>Close</button>
      </div>
    </dialog>
  );
}

function SettingsDialog() {
  const fps = useEditor((s) => s.project.settings.fps);
  return (
    <Dialog title="Project Settings">
      <div className="grid grid-cols-[110px_1fr] items-center gap-2 [&>:nth-child(odd)]:text-right">
        <span>Frame shape</span>
        <ShapeSelect className="field" />
        <label htmlFor="fps">Frame rate</label>
        <select
          id="fps"
          className="field"
          value={fps}
          onChange={(e) => {
            const fps = +e.target.value;
            editor().commit((p) => ({ ...p, settings: { ...p.settings, fps } }));
          }}
        >
          {[24, 25, 30, 50, 60].map((n) => (
            <option key={n} value={n}>{n} fps</option>
          ))}
        </select>
      </div>
    </Dialog>
  );
}

const SHORTCUTS: [group: string, keys: [action: string, keys: string[]][]][] = [
  ['Playback', [
    ['Play or pause', ['Space']],
    ['Move one frame', ['←', '→']],
    ['Move one second', ['Shift ←', 'Shift →']],
    ['Previous or next edit', ['↑', '↓']],
    ['Go to start or end', ['Home', 'End']],
    ['Loop', ['L']],
    ['Full screen viewer', ['F']],
  ]],
  ['Marks', [
    ['Add or remove marker', ['M']],
    ['Previous or next marker', ['Shift ↑', 'Shift ↓']],
    ['Mark in or out', ['I', 'O']],
    ['Clear in and out', ['Alt X']],
  ]],
  ['Editing', [
    ['Selection or blade tool', ['A', 'B']],
    ['Split at playhead', ['S']],
    ['Trim start or end to playhead', ['[', ']']],
    ['Delete', ['Del']],
    ['Delete and close the gap', ['Shift Del']],
    ['Snapping', ['N']],
    ['Cancel a drag', ['Esc']],
    ['Undo or redo', ['Ctrl Z', 'Ctrl Shift Z']],
  ]],
  ['View', [
    ['Zoom timeline', ['+', '-', 'Ctrl wheel']],
    ['Open a page', ['Shift 1 to 8']],
    ['Quick export', ['Ctrl E']],
  ]],
];

export function Dialogs() {
  const dialog = useEditor((s) => s.dialog);
  if (dialog === 'export') return <ExportDialog />;
  if (dialog === 'transcribe') return <TranscribeDialog />;
  if (dialog === 'speak') return <SpeakDialog />;
  if (dialog === 'settings') return <SettingsDialog />;
  if (dialog !== 'shortcuts') return null;
  return (
    <Dialog title="Keyboard Shortcuts" wide>
      <div className="gap-6 sm:columns-2">
        {SHORTCUTS.map(([group, rows]) => (
          <section key={group} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 border-b border-line pb-1 font-semibold text-bright">{group}</h3>
            <dl>
              {rows.map(([action, keys]) => (
                <div key={action} className="flex h-6 items-center justify-between gap-3">
                  <dt>{action}</dt>
                  <dd className="flex gap-1">
                    {keys.map((key) => (
                      <kbd key={key} className="rounded-[2px] border border-line bg-raised px-1.5 font-sans text-[11px] text-bright">{key}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
