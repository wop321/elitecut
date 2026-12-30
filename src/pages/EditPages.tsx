import { useEditor } from '../state/store';
import { Meters, Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { Inspector } from '../ui/Inspector';
import { Preview } from '../ui/Preview';
import { SourceViewer } from '../ui/SourceViewer';
import { Timeline } from '../ui/Timeline';

const ROWS = 'grid h-full min-h-0 grid-cols-[minmax(0,1fr)]';

/** Cut and Edit share their panels. Edit adds a source viewer and a free playhead. */
function EditorPage({ edit }: { edit: boolean }) {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const columns = [
    browser && (edit ? 'minmax(0,30fr)' : 'minmax(0,41fr)'),
    edit && 'minmax(0,35fr)',
    edit ? 'minmax(0,42fr)' : 'minmax(0,55fr)',
    side && (side === 'mixer' ? '304px' : 'clamp(272px,21vw,340px)'),
    'auto',
  ].filter(Boolean);
  return (
    <div className={`${ROWS} ${edit ? 'grid-rows-[minmax(0,51fr)_minmax(0,49fr)]' : 'grid-rows-[minmax(0,47fr)_minmax(0,53fr)]'}`}>
      <div className="grid min-h-0 gap-px bg-line" style={{ gridTemplateColumns: columns.join(' ') }}>
        {browser && <Browser />}
        {edit && <SourceViewer />}
        <Preview />
        {side === 'inspector' && <Inspector />}
        {side === 'mixer' && <Mixer />}
        <Meters />
      </div>
      <Timeline key={edit ? 'free' : 'fixed'} mode={edit ? 'free' : 'fixed'} />
    </div>
  );
}

export const CutPage = () => <EditorPage edit={false} />;
export const EditPage = () => <EditorPage edit />;
