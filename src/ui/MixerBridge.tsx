import { useEditor } from '../state/store';
import { TRACK_COLORS } from './drawTimeline';
import { LevelMeter, METER_MARKS, PeakLevel, Scale, meterTaper } from './MixerMeter';
import { MAIN_COLOR, channelsOf } from './MixerStrip';

function Cell({ id, name, color, trackId }: { id: string; name: string; color: string; trackId?: string }) {
  return (
    <div title={name} className="flex min-w-9 flex-1 flex-col border-l border-line">
      <LevelMeter history trackId={trackId} bar={9} className="mx-1.5 mt-2 flex-1" />
      <div className="flex h-6 shrink-0 items-center justify-between gap-1 overflow-hidden px-1.5 text-[11px]">
        <span className="text-bright">{id}</span>
        <span className="hidden @min-[340px]:inline">
          <PeakLevel trackId={trackId} />
        </span>
      </div>
      <div className="h-0.75 shrink-0" style={{ background: color }} />
    </div>
  );
}

/** Every track's level side by side, with the last seconds of each where there is room. */
export function MeterBridge() {
  const tracks = useEditor((s) => s.project.tracks);
  return (
    <section aria-label="Track levels" className="flex min-h-0 min-w-0 flex-col bg-panel">
      <h2 className="panel-title">Meters</h2>
      <div className="@container flex min-h-0 flex-1 overflow-x-auto">
        <div className="flex w-8 shrink-0 flex-col pr-1.5">
          <Scale marks={METER_MARKS} taper={meterTaper} className="mt-2 mb-6.75 flex-1" />
        </div>
        {channelsOf(tracks).map(({ id, track }) => (
          <Cell key={track.id} id={id} name={track.name} color={TRACK_COLORS.audio.edge} trackId={track.id} />
        ))}
        <Cell id="M1" name="Main" color={MAIN_COLOR} />
      </div>
    </section>
  );
}
