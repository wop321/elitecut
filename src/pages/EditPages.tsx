import { useEffect } from 'react';
import { editor, useEditor } from '../state/store';
import { Meters, Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { Split } from '../ui/controls';
import { Inspector } from '../ui/Inspector';
import { Metadata } from '../ui/Metadata';
import { Preview } from '../ui/Preview';
import { SourceViewer } from '../ui/SourceViewer';
import { Timeline } from '../ui/Timeline';

/** Cut and Edit share their panels. Edit has a free playhead and larger tracks. */
function EditorPage({ edit }: { edit: boolean }) {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const source = useEditor((s) => s.viewer === 'source');
  const columns = [
    browser && (edit ? 'minmax(0,29fr)' : 'minmax(0,41fr)'),
    edit ? 'minmax(0,44fr)' : 'minmax(0,55fr)',
    side && (side === 'mixer' ? 'fit-content(40vw)' : 'minmax(272px,27.3%)'),
    !edit && 'auto',
  ].filter(Boolean);

  // Moving through the timeline brings the timeline back into the viewer.
  useEffect(
    () =>
      useEditor.subscribe((s, before) => {
        if (s.viewer === 'source' && (s.playhead !== before.playhead || (s.playing && !before.playing))) {
          editor().set({ viewer: 'timeline' });
        }
      }),
    [],
  );
  return (
    <Split key={edit ? 'edit' : 'cut'} name={edit ? 'edit' : 'cut'} start={edit ? 64 : 50}>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={{ gridTemplateColumns: columns.join(' ') }}>
        {browser && <Browser />}
        {source ? <SourceViewer kind={edit ? 'edit' : 'cut'} /> : <Preview kind={edit ? 'edit' : 'cut'} />}
        {side === 'inspector' && <Inspector />}
        {side === 'metadata' && <Metadata />}
        {side === 'mixer' && <Mixer />}
        {!edit && <Meters />}
      </div>
      <Timeline mode={edit ? 'free' : 'fixed'} />
    </Split>
  );
}

export const CutPage = () => <EditorPage edit={false} />;
export const EditPage = () => <EditorPage edit />;
