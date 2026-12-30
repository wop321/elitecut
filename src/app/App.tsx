import { useEffect } from 'react';
import { ColorPage } from '../pages/ColorPage';
import { DeliverPage } from '../pages/DeliverPage';
import { CutPage, EditPage } from '../pages/EditPages';
import { FairlightPage } from '../pages/FairlightPage';
import { FusionPage } from '../pages/FusionPage';
import { MediaPage } from '../pages/MediaPage';
import { PhotoPage } from '../pages/PhotoPage';
import { importFiles } from '../state/media';
import { editor, useEditor, type Page } from '../state/store';
import { Dialogs } from '../ui/Dialogs';
import { Icon } from '../ui/Icon';
import { MenuBar } from '../ui/MenuBar';
import { PageBar, PanelBar } from '../ui/PanelBar';
import { handleKey, notePointer } from './actions';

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
    <div role="status" className="fixed bottom-14 left-1/2 z-20 -translate-x-1/2">
      {notice && (
        <div className="flex max-w-[90vw] items-center gap-2 rounded-[3px] border border-black border-l-2 border-l-mark bg-raised py-0.5 pr-1 pl-3 text-bright">
          {notice}
          <button className="tool" onClick={() => editor().set({ notice: null })} aria-label="Dismiss">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

const PAGES: Record<Page, () => React.ReactNode> = {
  media: MediaPage,
  photo: PhotoPage,
  cut: CutPage,
  edit: EditPage,
  fusion: FusionPage,
  color: ColorPage,
  fairlight: FairlightPage,
  deliver: DeliverPage,
};

export function App() {
  const Current = PAGES[useEditor((s) => s.page)];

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
    window.addEventListener('pointerdown', notePointer, true);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('pointerdown', notePointer, true);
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
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto]">
      <MenuBar />
      <PanelBar />
      <main className="min-h-0">
        <Current />
      </main>
      <PageBar />
      <Dialogs />
      <Notice />
    </div>
  );
}
