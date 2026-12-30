import { useEditor } from '../state/store';
import { TRACK_COLORS } from './drawTimeline';
import { LevelMeter, METER_MARKS, PeakLevel, Scale, meterTaper } from './MixerMeter';
import { MAIN_COLOR, channelsOf } from './MixerStrip';

function Cell({ id, name, color, trackId, wide = false }: { id: string; name: string; color: string; trackId?: string; wide?: boolean }) {
  return (
    <div title={name} className={`flex shrink-0 flex-col items-center ${wide ? 'w-16 border-l border-line' : 'w-8'}`}>
      <div className="mt-2.5 h-0.75 w-5 rounded-full" style={{ background: color }} />
      <span className="h-7 pt-1.5 text-[11px] leading-none whitespace-nowrap">{id}</span>
      <LevelMeter trackId={trackId} className="mb-3 w-3.5 flex-1 outline-1 outline-[#3a3b40]" />
    </div>
  );
}

/** Every track's level side by side, then the whole mix. */
export function MeterBridge({ plain = false }: { plain?: boolean }) {
  const tracks = useEditor((s) => s.project.tracks);
  const scale = <Scale marks={METER_MARKS} taper={meterTaper} className="mt-10.25 mb-3 w-6 shrink-0" />;
  return (
    <section aria-label="Track levels" className="flex min-h-0 min-w-0 flex-1 bg-panel">
      <div className="flex min-w-0 flex-1 overflow-x-auto">
        {scale}
        {channelsOf(tracks).map(({ id, track }) => (
          <Cell key={track.id} id={id} name={track.name} color={TRACK_COLORS.audio.edge} trackId={track.id} />
        ))}
      </div>
      {!plain && (
        <div className="flex w-[34%] min-w-0 shrink-0 flex-col border-l border-line">
          <h3 className="flex h-6 shrink-0 items-center justify-between border-b border-line px-2.5 text-bright">
            Control Room
            <span className="text-[11px] text-ink">Peak <PeakLevel /></span>
          </h3>
          <LevelMeter history bar={9} className="m-2.5 flex-1" />
        </div>
      )}
      <Cell wide id="Bus 1" name="Main" color={MAIN_COLOR} />
    </section>
  );
}
