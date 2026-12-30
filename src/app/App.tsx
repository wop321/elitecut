import { useEffect } from 'react';
import { importFiles } from '../state/media';
import { editor, useEditor } from '../state/store';
import { Meters, Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { Dialogs } from '../ui/Dialogs';
import { Icon } from '../ui/Icon';
import { Inspector } from '../ui/Inspector';
import { MenuBar } from '../ui/MenuBar';
import { PageBar, PanelBar } from '../ui/PanelBar';
import { Preview } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';
import { handleKey } from './actions';

const unsupported =
  !('VideoDecoder' in window) || !('VideoEncoder' in window) || !('OffscreenCanvas' in window);

function Notice() {
  const notice = useEditor((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => editor().set({ notice: null }), 9000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div role="status" className="fixed bottom-12 left-1/2 z-20 -translate-x-1/2">
      {notice && (
        <div className="flex max-w-[90vw] items-center gap-2 rounded-md border border-black bg-raised py-1.5 pr-1.5 pl-3 text-bright shadow-lg">
          {notice}
          <button className="tool" onClick={() => editor().set({ notice: null })} aria-label="Dismiss">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

export function App() {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);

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
        <h1 className="mb-2 text-lg font-semibold text-bright">EliteCut needs a newer browser</h1>
        <p>It uses your graphics hardware through WebCodecs. Open it in a current version of Chrome or Edge.</p>
      </main>
    );
  }
  const columns = [
    browser && 'minmax(0,41fr)',
    'minmax(0,55fr)',
    side && 'clamp(210px,20vw,300px)',
    'auto',
  ].filter(Boolean);
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,46fr)_minmax(0,44fr)_auto]">
      <MenuBar />
      <PanelBar />
      <main className="grid min-h-0 gap-px bg-line" style={{ gridTemplateColumns: columns.join(' ') }}>
        {browser && <Browser />}
        <Preview />
        {side === 'inspector' && <Inspector />}
        {side === 'mixer' && <Mixer />}
        <Meters />
      </main>
      <Timeline />
      <PageBar />
      <Dialogs />
      <Notice />
    </div>
  );
}
