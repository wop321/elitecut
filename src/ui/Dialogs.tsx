import { useEffect, useRef, type ReactNode } from 'react';
import { editor, useEditor } from '../state/store';
import { ExportDialog } from './ExportDialog';
import { ShapeSelect } from './Preview';

function Dialog({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onClose={() => editor().set({ dialog: null })}
      className="m-auto w-[min(420px,92vw)] rounded-md border border-black bg-panel p-5 text-ink backdrop:bg-black/60"
    >
      <h2 id="dialog-title" className="mb-4 text-[15px] font-semibold text-bright">{title}</h2>
      {children}
      <div className="mt-5 flex justify-end">
        <button className="btn" onClick={() => ref.current!.close()}>Close</button>
      </div>
    </dialog>
  );
}

function SettingsDialog() {
  const fps = useEditor((s) => s.project.settings.fps);
  return (
    <Dialog title="Project Settings">
      <div className="grid grid-cols-[100px_1fr] items-center gap-2">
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

const SHORTCUTS = [
  ['Play or pause', 'Space'],
  ['Move one frame', '← →'],
  ['Move one second', 'Shift+← →'],
  ['Previous or next edit', '↑ ↓'],
  ['Go to start or end', 'Home End'],
  ['Split at playhead', 'S'],
  ['Trim start or end to playhead', '[ ]'],
  ['Delete', 'Del'],
  ['Delete and close the gap', 'Shift+Del'],
  ['Selection or blade tool', 'A B'],
  ['Add or remove marker', 'M'],
  ['Previous or next marker', 'Shift+↑ ↓'],
  ['Mark in or out', 'I O'],
  ['Clear in and out', 'Alt+X'],
  ['Open a page', 'Shift+1 to 8'],
  ['Snapping', 'N'],
  ['Loop', 'L'],
  ['Zoom timeline', '+ -, or Ctrl+wheel'],
  ['Cancel a drag', 'Esc'],
];

export function Dialogs() {
  const dialog = useEditor((s) => s.dialog);
  if (dialog === 'export') return <ExportDialog />;
  if (dialog === 'settings') return <SettingsDialog />;
  if (dialog !== 'shortcuts') return null;
  return (
    <Dialog title="Keyboard Shortcuts">
      <dl className="grid grid-cols-[1fr_auto] gap-y-1.5">
        {SHORTCUTS.map(([action, keys]) => (
          <div key={action} className="contents">
            <dt>{action}</dt>
            <dd className="text-right text-bright">{keys}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
