import { useEditor } from '../state/store';
import { Mixer } from '../ui/Audio';
import { Browser } from '../ui/Browser';
import { MeterBridge } from '../ui/MixerBridge';
import { Preview } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';

export function FairlightPage() {
  const browser = useEditor((s) => s.browser);
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_fit-content(36vw)] gap-px bg-line">
      <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,38fr)_minmax(0,62fr)]">
        <div
          className={`grid min-h-0 gap-px ${
            browser
              ? 'grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,max(48%,480px))]'
              : 'grid-cols-[minmax(0,1fr)_minmax(0,max(42%,480px))]'
          }`}
        >
          {browser && <Browser />}
          <MeterBridge />
          <Preview />
        </div>
        <Timeline mode="free" audioOnly />
      </div>
      <Mixer full />
    </div>
  );
}
