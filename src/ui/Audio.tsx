import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { LevelMeter, METER_MARKS, Scale, meterTaper } from './MixerMeter';
import { MainStrip, TrackStrip, channelsOf } from './MixerStrip';

/** The level of the whole mix, beside the viewer. */
export function Meters({ transport = true }: { transport?: boolean }) {
  const muted = useEditor((s) => s.muted);
  return (
    <section aria-label="Audio levels" className="flex min-h-0 w-16 flex-col items-center bg-base">
      <div className="grid h-7.5 shrink-0 place-items-center">
        <Tool
          icon={muted ? 'speakerOff' : 'speaker'}
          label={muted ? 'Unmute preview' : 'Mute preview'}
          on={!muted}
          onClick={() => editor().set({ muted: !muted })}
        />
      </div>
      <div className="flex min-h-0 w-full flex-1 gap-1.5 px-2.5 pt-2 pb-3">
        <Scale marks={METER_MARKS} taper={meterTaper} className="w-5" />
        <LevelMeter className="flex-1" />
      </div>
      {transport && <div className="h-10.75 w-full shrink-0 border-t border-line" />}
    </section>
  );
}

/** One strip per track, then the main level. Full strips add an equalizer. */
export function Mixer({ full = false }: { full?: boolean }) {
  const tracks = useEditor((s) => s.project.tracks);
  const solo = tracks.some((t) => t.solo);
  return (
    <aside aria-label="Mixer" className="flex min-h-0 min-w-0 flex-col bg-panel">
      <h2 className="panel-title">Mixer</h2>
      <div className="flex min-h-0 flex-1 overflow-auto">
        {channelsOf(tracks).map(({ id, track }) => (
          <TrackStrip key={track.id} id={id} track={track} full={full} silenced={solo && !track.solo} />
        ))}
        <MainStrip full={full} />
      </div>
    </aside>
  );
}
