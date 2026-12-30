import { useEffect } from 'react';
import { importFiles } from '../state/media';
import { editor, useEditor } from '../state/store';
import { projectDuration } from '../model/ops';
import { ExportDialog } from '../ui/ExportDialog';
import { Icon } from '../ui/Icon';
import { Inspector } from '../ui/Inspector';
import { MediaBin } from '../ui/MediaBin';
import { Preview } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';
import { handleKey } from './actions';

const unsupported =
  !('VideoDecoder' in window) || !('VideoEncoder' in window) || !('OffscreenCanvas' in window);

function Header() {
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const empty = useEditor((s) => projectDuration(s.project) === 0);
  const { undo, redo, set } = editor();
  return (
    <header className="flex h-11 items-center gap-1 border-b border-line bg-panel px-3">
      <h1 className="mr-4 text-[15px] font-semibold">EliteCut</h1>
      <button className="btn px-1.5" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
        <Icon name="undo" />
      </button>
      <button className="btn px-1.5" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
        <Icon name="redo" />
      </button>
      <button className="btn btn-primary ml-auto" disabled={empty} onClick={() => set({ exportOpen: true })}>
        Export
      </button>
    </header>
  );
}

function Notice() {
  const notice = useEditor((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => editor().set({ notice: null }), 9000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div role="status" className="fixed bottom-4 left-1/2 z-20 -translate-x-1/2">
      {notice && (
        <div className="flex max-w-[90vw] items-center gap-2 rounded-md border border-line bg-raised py-1.5 pr-1.5 pl-3 shadow-lg">
          {notice}
          <button className="btn px-1.5" onClick={() => editor().set({ notice: null })} aria-label="Dismiss">
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}

export function App() {
  const exportOpen = useEditor((s) => s.exportOpen);

  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    // The timeline handles its own drops; anywhere else just imports.
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      void importFiles([...e.dataTransfer.files]);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (unsupported) {
    return (
      <main className="mx-auto max-w-md p-10">
        <h1 className="mb-2 text-lg font-semibold">EliteCut needs a newer browser</h1>
        <p className="text-dim">
          It uses your graphics hardware through WebCodecs. Open it in a current version of Chrome or Edge.
        </p>
      </main>
    );
  }
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_clamp(230px,40vh,440px)]">
      <Header />
      <main className="grid min-h-0 grid-cols-[clamp(170px,19vw,280px)_minmax(0,1fr)_clamp(200px,21vw,290px)]">
        <MediaBin />
        <Preview />
        <Inspector />
      </main>
      <Timeline />
      {exportOpen && <ExportDialog />}
      <Notice />
    </div>
  );
}
