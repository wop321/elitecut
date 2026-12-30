import { useEditor } from '../state/store';
import { Meters, Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { Inspector } from '../ui/Inspector';
import { Preview } from '../ui/Preview';
import { SourceViewer } from '../ui/SourceViewer';
import { Timeline } from '../ui/Timeline';

const ROWS = 'grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,51fr)_minmax(0,49fr)]';

/** Cut and Edit share their panels. Edit adds a source viewer and a free playhead. */
function EditorPage({ edit }: { edit: boolean }) {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const columns = [
    browser && (edit ? 'minmax(0,30fr)' : 'minmax(0,41fr)'),
    edit && 'minmax(0,35fr)',
    edit ? 'minmax(0,42fr)' : 'minmax(0,55fr)',
    side && 'clamp(210px,20vw,300px)',
    'auto',
  ].filter(Boolean);
  return (
    <div className={ROWS}>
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

export function AudioPage() {
  const browser = useEditor((s) => s.browser);
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_auto] gap-px bg-line">
      <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,38fr)_minmax(0,62fr)]">
        <div className={`grid min-h-0 gap-px ${browser ? 'grid-cols-2' : ''}`}>
          {browser && <Browser />}
          <Preview />
        </div>
        <Timeline mode="free" audioOnly />
      </div>
      <div className="flex min-h-0 max-w-[46vw] gap-px">
        <Mixer full />
        <Meters transport={false} />
      </div>
    </div>
  );
}
