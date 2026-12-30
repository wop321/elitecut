import { useEditor } from '../state/store';
import { Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { timecode } from '../ui/format';
import { Inspector } from '../ui/Inspector';
import { MeterBridge } from '../ui/MixerBridge';
import { PlayButtons, Preview, Speaker } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';

function TransportRow() {
  const text = useEditor((s) => timecode(s.playhead, s.project.settings.fps));
  return (
    <div className="grid h-9 shrink-0 grid-cols-[230px_1fr_auto_1fr] items-center border-b border-line bg-base pr-3.5 text-bright">
      <span aria-label="Playhead position" className="text-center text-[20px] leading-none tabular-nums">{text}</span>
      <span className="pl-10">Timeline</span>
      <PlayButtons />
      <span className="flex items-center justify-end gap-3 text-dim">
        Bus 1
        <Speaker />
      </span>
    </div>
  );
}

export function FairlightPage() {
  const browser = useEditor((s) => s.browser);
  const side = useEditor((s) => s.side);
  const meters = useEditor((s) => !s.hidden.includes('fairlight.meters'));
  const columns = [browser && '29%', 'minmax(0,1fr)', side === 'mixer' && 'fit-content(40vw)', side && side !== 'mixer' && 'minmax(260px,27.3%)'];
  return (
    <div className="flex h-full min-h-0 flex-col">
      {meters && (
        <div className="flex h-50 shrink-0 gap-px border-b border-line bg-line">
          <MeterBridge />
          <div className="w-[23%] shrink-0 [&>section]:h-full"><Preview bare /></div>
        </div>
      )}
      <TransportRow />
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={{ gridTemplateColumns: columns.filter(Boolean).join(' ') }}>
        {browser && <Browser />}
        <Timeline mode="free" audioOnly />
        {side === 'mixer' && <Mixer full />}
        {side === 'inspector' && <Inspector />}
      </div>
    </div>
  );
}
